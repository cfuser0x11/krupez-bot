import { Context } from 'telegraf';
import * as fs from 'fs';
import * as path from 'path';
import axios from 'axios';
import * as crypto from 'crypto';
import { initUser } from './db';
import { downloadMedia, downloadVideo, extractCoverAsync, resizeThumbnailTo320Async, embedCoverToMp3 } from './engine';
import { downloadSpotify } from './apps/spotify';
import { scrapeYandexMetadata } from './apps/yandex';
import { sendToUser, sendAlbumToUser, trySendFromCache } from './cache';
import { getUserSettings, getPlatformMode } from './menu';
import { getUserLang, getText, t } from './i18n';
import { findAppForUrl } from './apps';
import { downloadTwitter } from './apps/twitter';

const SPINNER = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];

// Map of URL hashes for "ask" mode callbacks (bounded with TTL)
const askPendingUrls = new Map<string, { url: string; ts: number }>();
const PENDING_URL_TTL_MS = 15 * 60 * 1000;

function getAskUrlHash(url: string): string {
  const now = Date.now();
  for (const [k, v] of askPendingUrls) {
    if (now - v.ts > PENDING_URL_TTL_MS) askPendingUrls.delete(k);
  }
  const hash = crypto.createHash('md5').update(url).digest('hex').substring(0, 10);
  askPendingUrls.set(hash, { url, ts: now });
  return hash;
}

export function detectPlatform(url: string): 'ytmusic' | 'youtube' | 'tiktok' | 'x' | 'other' {
  if (url.includes('music.youtube.com')) return 'ytmusic';
  if (url.includes('youtube.com') || url.includes('youtu.be')) return 'youtube';
  if (url.includes('tiktok.com')) return 'tiktok';
  if (url.includes('twitter.com') || url.includes('x.com')) return 'x';
  return 'other';
}

export function normalizeUrl(url: string): string {
  try {
    const parsed = new URL(url.trim());
    const trackingParams = [
      'si', 'pp', 'igsh', 'igshid', 's', 't', 'fbclid',
      'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'
    ];
    for (const p of trackingParams) {
      parsed.searchParams.delete(p);
    }
    return parsed.toString();
  } catch (e) {}
  return url.trim();
}

export async function downloadYandexTrack(
  cleanUrl: string,
  outputDir: string,
  audioQuality: string = 'high'
): Promise<{ filePath: string; title: string; artists: string; album: string; fileName: string; thumbPath?: string } | null> {
  const yandexMeta = await scrapeYandexMetadata(cleanUrl);
  const safeTitle = (yandexMeta.title || 'yandex_track').replace(/[\/\\?%*:|"<>]/g, '_');
  const fileName = `${safeTitle}.mp3`;
  const filePath = path.join(outputDir, fileName);

  if (!fs.existsSync(outputDir)) fs.mkdirSync(outputDir, { recursive: true });

  const query = `ytsearch1:${yandexMeta.artists} ${yandexMeta.title} audio`.trim();
  const downloadedPath = await downloadMedia({
    url: query,
    format: 'mp3',
    outputDir,
    quality: audioQuality
  });

  if (!downloadedPath || !fs.existsSync(downloadedPath)) {
    return null;
  }

  if (path.resolve(downloadedPath) !== path.resolve(filePath)) {
    await fs.promises.copyFile(downloadedPath, filePath);
    await fs.promises.unlink(downloadedPath).catch(() => {});
  }

  let thumbPath: string | undefined;
  if (yandexMeta.thumbnail) {
    try {
      const rawThumb = path.join(outputDir, `.thumb_raw_${Date.now()}.jpg`);
      const thumbWriter = fs.createWriteStream(rawThumb);
      const thumbResponse = await axios({ url: yandexMeta.thumbnail, method: 'GET', responseType: 'stream' });
      await new Promise<void>((resolve, reject) => {
        thumbResponse.data.pipe(thumbWriter);
        thumbWriter.on('finish', resolve);
        thumbWriter.on('error', reject);
      });
      thumbPath = await resizeThumbnailTo320Async(rawThumb);
      if (rawThumb !== thumbPath && fs.existsSync(rawThumb)) {
        await fs.promises.unlink(rawThumb).catch(() => {});
      }
    } catch {}
  }

  if (thumbPath && fs.existsSync(thumbPath)) {
    await embedCoverToMp3(filePath, thumbPath, yandexMeta.title, yandexMeta.artists);
  }

  return {
    filePath,
    title: yandexMeta.title,
    artists: yandexMeta.artists,
    album: yandexMeta.album || 'Unknown',
    fileName,
    thumbPath
  };
}

export function extractUrlFromCtx(ctx: Context): string | null {
  const msg: any = ctx.message || ctx.channelPost;
  if (!msg) return null;

  const text = msg.text || msg.caption || '';
  const urlMatch = text.match(/https?:\/\/[^\s]+/i);
  if (urlMatch) {
    return urlMatch[0];
  }

  if (msg.reply_to_message) {
    const replyText = msg.reply_to_message.text || msg.reply_to_message.caption || '';
    const replyMatch = replyText.match(/https?:\/\/[^\s]+/i);
    if (replyMatch) {
      return replyMatch[0];
    }
  }

  return null;
}

async function deleteRequestMessage(ctx: Context) {
  // In private chats (DM), NEVER delete user request messages or links
  if (ctx.chat?.type === 'private') {
    return;
  }

  const msg: any = ctx.message || ctx.channelPost || (ctx.update as any)?.edited_channel_post;
  if (!msg) return;

  const text = msg.text || msg.caption || '';
  const isCommand = /^\/(download|d|ddd)(\s+|$)/i.test(text.trim());

  // Only delete if it's an explicit /d, /ddd, or /download command in channels/groups
  if (isCommand && msg.message_id) {
    try {
      await ctx.telegram.deleteMessage(ctx.chat!.id, msg.message_id);
    } catch (e) {}
  }
}

async function deleteStatusMessage(ctx: Context, statusMsgId: number) {
  try {
    await ctx.telegram.deleteMessage(ctx.chat!.id, statusMsgId);
  } catch (e) {
    try {
      const userId = ctx.from?.id || ctx.chat?.id || 0;
      await ctx.telegram.editMessageText(ctx.chat!.id, statusMsgId, undefined, await t(userId, 'done'));
    } catch (e2) {}
  }
}

/**
 * Handle URL download requests for private chats, groups, and channels
 */
export async function handleDownload(ctx: Context, text?: string, overrideMode?: 'video' | 'audio') {
  const userId = ctx.from?.id || 0;
  if (userId) {
    await initUser(BigInt(userId));
  }
  const lang = await getUserLang(userId);

  const urlText = text || (ctx.message && 'text' in ctx.message ? ctx.message.text : '');
  if (!urlText) {
    console.debug('[handleDownload] Empty urlText received, skipping.');
    return ctx.reply('Please provide a valid link.');
  }

  const cleanUrl = normalizeUrl(urlText);
  const settings = await getUserSettings(userId);
  const platform = detectPlatform(cleanUrl);

  console.debug('[handleDownload] Processing request:', {
    userId,
    chatId: ctx.chat?.id,
    chatType: ctx.chat?.type,
    urlText,
    cleanUrl,
    platform,
    overrideMode
  });

  // Delete request command message BEFORE download in groups/channels
  await deleteRequestMessage(ctx);

  // Check user mode preference if not explicitly overridden by interactive prompt
  if (platform !== 'other' && !overrideMode) {
    const mode = await getPlatformMode(userId, platform);
    if (mode === 'ask') {
      console.debug('[handleDownload] Platform mode is "ask", prompting format choice for:', cleanUrl);
      const hash = getAskUrlHash(cleanUrl);
      const btnVideo = getText(lang, 'mode_video');
      const btnAudio = getText(lang, 'mode_audio');
      await ctx.reply(getText(lang, 'ask_prompt'), {
        reply_markup: {
          inline_keyboard: [
            [
              { text: btnVideo, callback_data: `askdl_video_${hash}` },
              { text: btnAudio, callback_data: `askdl_audio_${hash}` }
            ]
          ]
        }
      });
      return;
    }
  }

  const userMode = overrideMode || (platform !== 'other' ? await getPlatformMode(userId, platform) : 'audio');
  const isAudioDownload = userMode === 'audio' || cleanUrl.includes('open.spotify.com') || cleanUrl.includes('music.yandex.');
  const requestedType: 'video' | 'audio' = isAudioDownload ? 'audio' : 'video';

  console.debug('[handleDownload] Target download mode resolved:', { userMode, isAudioDownload, requestedType });

  // 1. FAST CACHE CHECK
  console.debug('[handleDownload] Checking cache database for:', cleanUrl);
  const cacheSent = await trySendFromCache(ctx, cleanUrl, settings, requestedType);
  if (cacheSent) {
    console.debug('[handleDownload] Fast cache HIT! Delivered cached media for:', cleanUrl);
    await deleteRequestMessage(ctx);
    return;
  }

  ctx.sendChatAction(requestedType === 'audio' ? 'upload_voice' : 'upload_video').catch(() => {});
  console.debug('[handleDownload] Cache MISS. Proceeding with active download pipeline.');
  const format = settings.format || 'mp3';
  const outputDir = settings.outputDir || 'downloads';
  const audioQuality = settings.audio_quality || 'high';
  const videoQuality = settings.video_quality || '720';

  const processingText = getText(lang, 'processing');
  const initialStatusText = `${processingText} ${SPINNER[0]}`;
  const statusMsg = await ctx.reply(initialStatusText);
  console.debug('[handleDownload] Created status spinner message:', statusMsg.message_id);

  let spinnerIdx = 0;
  let lastProgressText = '';
  let lastEditedText = initialStatusText;
  let lastEditAt = 0;
  let editInFlight = false;

  const updateStatus = async () => {
    const now = Date.now();
    if (editInFlight || now - lastEditAt < 1000) return;

    const showDebug = settings.show_debug !== false;
    const textToShow = (showDebug && lastProgressText)
      ? `${processingText} ${SPINNER[spinnerIdx]}\n${lastProgressText}`
      : `${processingText} ${SPINNER[spinnerIdx]}`;

    if (textToShow !== lastEditedText) {
      lastEditedText = textToShow;
      lastEditAt = now;
      editInFlight = true;
      try {
        await ctx.telegram.editMessageText(ctx.chat!.id, statusMsg.message_id, undefined, textToShow);
      } catch (e) {} finally {
        editInFlight = false;
      }
    }
  };

  const onProgress = (pText: string) => {
    lastProgressText = pText;
    updateStatus();
  };

  const animInterval = setInterval(() => {
    spinnerIdx = (spinnerIdx + 1) % SPINNER.length;
    updateStatus();
  }, 1200);

  try {
    const matchedApp = findAppForUrl(cleanUrl);
    if (matchedApp) {
      const appRes = await matchedApp.download(cleanUrl, outputDir, { quality: audioQuality, onProgress });
      clearInterval(animInterval);
      if (appRes && appRes.imagePaths && appRes.imagePaths.length === 1 && !appRes.localPath) {
        appRes.localPath = appRes.imagePaths[0];
        appRes.isVideo = false;
      }
      if (appRes && appRes.imagePaths && appRes.imagePaths.length > 1) {
        const validImages = appRes.imagePaths.filter(p => fs.existsSync(p));
        await sendAlbumToUser(ctx, validImages, cleanUrl, undefined, settings);
        for (const p of validImages) { try { fs.unlinkSync(p); } catch {} }
        try { await ctx.telegram.deleteMessage(ctx.chat!.id, statusMsg.message_id); } catch (e) {}
      } else if (appRes && appRes.localPath && fs.existsSync(appRes.localPath)) {
        const mediaType = appRes.isAudio ? 'audio' : (appRes.isVideo !== false ? 'video' : 'photo');
        await sendToUser(ctx, appRes.localPath, cleanUrl, {
          title: appRes.title,
          artists: appRes.artists,
          album: appRes.album,
          fileName: path.basename(appRes.localPath),
          thumbPath: appRes.thumbPath
        }, settings, mediaType as any);
        try { fs.unlinkSync(appRes.localPath); } catch {}
        await deleteStatusMessage(ctx, statusMsg.message_id);
      }
      await deleteRequestMessage(ctx);
    } else if (isAudioDownload && !cleanUrl.includes('tiktok.com')) {
      if (cleanUrl.includes('music.yandex.')) {
        const yRes = await downloadYandexTrack(cleanUrl, outputDir, audioQuality);
        clearInterval(animInterval);

        if (yRes && fs.existsSync(yRes.filePath)) {
          await sendToUser(ctx, yRes.filePath, cleanUrl, {
            title: yRes.title,
            artists: yRes.artists,
            album: yRes.album,
            fileName: yRes.fileName,
            thumbPath: yRes.thumbPath
          }, settings, 'audio');

          if (yRes.thumbPath && fs.existsSync(yRes.thumbPath)) {
            await fs.promises.unlink(yRes.thumbPath).catch(() => {});
          }
          await deleteStatusMessage(ctx, statusMsg.message_id);
          await deleteRequestMessage(ctx);
        } else {
          await ctx.reply('Could not retrieve Yandex Music track.');
        }
      } else {
        // Generic Audio download via yt-dlp (YouTube, YT Music, SoundCloud, X audio)
        const downloadedFilePath = await downloadMedia({
          url: cleanUrl,
          format,
          outputDir,
          quality: audioQuality,
          onProgress
        });

        clearInterval(animInterval);

        if (downloadedFilePath && fs.existsSync(downloadedFilePath)) {
          const fileName = path.basename(downloadedFilePath);
          const coverPath = await extractCoverAsync(downloadedFilePath);

          await sendToUser(ctx, downloadedFilePath, cleanUrl, {
            fileName,
            thumbPath: coverPath
          }, settings, 'audio');

          if (coverPath && fs.existsSync(coverPath)) {
            try { fs.unlinkSync(coverPath); } catch {}
          }

          await deleteStatusMessage(ctx, statusMsg.message_id);
          await deleteRequestMessage(ctx);
        } else {
          await ctx.reply('Could not retrieve audio file.');
        }
      }
    } else if (cleanUrl.includes('twitter.com') || cleanUrl.includes('x.com')) {
      // Handle X / Twitter Video or Photo Tweets
      let downloadedFilePath = '';
      try {
        downloadedFilePath = await downloadVideo({
          url: cleanUrl,
          outputDir,
          videoQuality,
          onProgress
        });
      } catch (xErr: any) {
        console.warn('[handleDownload] Twitter video download failed, checking for photos:', xErr?.message || xErr);
      }

      clearInterval(animInterval);

      if (downloadedFilePath && fs.existsSync(downloadedFilePath)) {
        const fileName = path.basename(downloadedFilePath);
        const coverPath = await extractCoverAsync(downloadedFilePath);

        await sendToUser(ctx, downloadedFilePath, cleanUrl, {
          fileName,
          thumbPath: coverPath
        }, settings, 'video');

        if (coverPath && fs.existsSync(coverPath)) {
          try { fs.unlinkSync(coverPath); } catch {}
        }

        await deleteStatusMessage(ctx, statusMsg.message_id);
        await deleteRequestMessage(ctx);
      } else {
        // Try Twitter photo download via vxtwitter / fxtwitter API
        const photoResult = await downloadTwitter(cleanUrl, outputDir);
        if (photoResult?.imagePaths && photoResult.imagePaths.length > 0) {
          if (photoResult.imagePaths.length === 1) {
            await sendToUser(ctx, photoResult.imagePaths[0], cleanUrl, {
              fileName: path.basename(photoResult.imagePaths[0])
            }, settings, 'photo');
          } else {
            await sendAlbumToUser(ctx, photoResult.imagePaths, cleanUrl, undefined, settings);
          }
          await deleteStatusMessage(ctx, statusMsg.message_id);
          await deleteRequestMessage(ctx);
        } else {
          throw new Error('Could not download video or photos from X / Twitter.');
        }
      }
    } else {
      // Handle YouTube Video (MP4)
      let downloadedFilePath = await downloadVideo({
        url: cleanUrl,
        outputDir,
        videoQuality,
        onProgress
      });

      clearInterval(animInterval);

      if (downloadedFilePath && fs.existsSync(downloadedFilePath)) {
        const fileName = path.basename(downloadedFilePath);
        const coverPath = await extractCoverAsync(downloadedFilePath);

        await sendToUser(ctx, downloadedFilePath, cleanUrl, {
          fileName,
          thumbPath: coverPath
        }, settings, 'video');

        if (coverPath && fs.existsSync(coverPath)) {
          try { fs.unlinkSync(coverPath); } catch {}
        }

        await deleteStatusMessage(ctx, statusMsg.message_id);
        await deleteRequestMessage(ctx);
      } else {
        await ctx.reply('Download complete, but media file not found.');
      }
    }
  } catch (err: any) {
    clearInterval(animInterval);
    console.error('Error in handleDownload:', err);
    if (statusMsg) {
      await deleteStatusMessage(ctx, statusMsg.message_id);
    }
    const detail = err?.message ? `: ${err.message}` : '';
    await ctx.reply(`${await t(userId, 'error')}${detail}`);
  }
}

export async function handleAskCallback(ctx: Context) {
  const cb = ctx.callbackQuery;
  if (!cb || !('data' in cb)) return;

  const data = cb.data;
  const parts = data.split('_');
  const mode = parts[1] as 'video' | 'audio';
  const hash = parts[2];
  const entry = askPendingUrls.get(hash);
  const cleanUrl = entry?.url;

  try {
    await ctx.answerCbQuery();
    await ctx.deleteMessage();
  } catch {}

  if (!cleanUrl) {
    const userId = ctx.from!.id;
    return await ctx.reply(await t(userId, 'error'));
  }

  await handleDownload(ctx, cleanUrl, mode);
}
