---
name: ai-deploy
description: End-to-end deployment workflow for Krupez Bot (Docker Compose or bare-metal Node.js). Use when asked to deploy, update, configure, or troubleshoot krupez-bot on a server or local environment.
---

# AI Deploy — Krupez Bot

Follow this procedure to deploy or update `krupez-bot` cleanly.

## 1. Pre-flight Environment Check

Determine the target deployment mode:
- **Docker (Recommended):** Check `docker --version` and `docker compose version`.
- **Bare-metal (Node.js):** Check `node -v` (must be `20`–`23`, recommended `22`), `python3 --version`, `ffmpeg -version`, and `ffprobe -version`.

## 2. Clone or Update Repository (with Submodules)

Fresh deploy:
```bash
git clone --recursive https://github.com/cfuser0x11/krupez-bot.git
cd krupez-bot
```

Update existing deploy:
```bash
git pull origin main
git submodule update --init --recursive
```

## 3. Configure `.env`

Check whether the user already provided the required credentials/IDs (in their message or via an existing `.env` / uploaded config file).

**If any required values are missing, STOP and ask the user before creating `.env` or starting the bot:**
1. **`BOT_TOKEN`** *(required)* — primary Telegram bot token from `@BotFather`.
2. **Multi-bot mode (`MULTIPLE_TOKENS`)** — whether to run additional bots (`BOT_TOKEN_1`, `BOT_TOKEN_2`, ...).
3. **`CHANNEL_ID`** — archive channel/group ID (e.g. `-100...`) for cross-bot `file_id` caching (auto-ignored in updates). Ask if they want caching enabled or direct-send only.
4. **`BLOCKED_CHAT_IDS`** *(optional)* — any extra chat/channel IDs to ignore (comma-separated).
5. **`BOT_USERNAME`** *(optional)* — fallback username for `via` links (defaults to `krupezbot`).

Once provided, write `.env` in the project root (never commit `.env` to Git):

```env
BOT_TOKEN="<telegram_bot_token>"
MULTIPLE_TOKENS="false"
# BOT_TOKEN_1="..."
# BOT_TOKEN_2="..."

# Archive channel/group ID for cross-bot file_id caching (auto-ignored in updates)
CHANNEL_ID="-100..."
BLOCKED_CHAT_IDS=""
BOT_USERNAME="krupezbot"
LOG_LEVEL="info"
```

If `BOT_TOKEN` is missing, ask the user before starting the service.

## 4A. Deploy with Docker Compose (Recommended)

```bash
docker compose up -d --build
```

- SQLite database is persisted in `./prisma` (`dev.db`).
- Temporary downloads use `./downloads`.
- `Dockerfile` automatically installs `ffmpeg`, `ffprobe`, `python3`, `yt-dlp`, runs `npx prisma db push`, and starts `node dist/index.js`.

## 4B. Deploy Bare-metal (Linux / Windows)

1. Install `yt-dlp` binary into `bin/yt-dlp` (on Linux: `mkdir -p bin && curl -L https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o bin/yt-dlp && chmod +x bin/yt-dlp`).
2. Install dependencies, initialize SQLite, and build:
   ```bash
   npm ci
   npx prisma generate
   npx prisma db push
   npm run build
   ```
3. Start the daemon (`npm start` or under `systemd` / `pm2`).

## 5. Verify Startup & Health

Inspect startup logs (`docker compose logs -n 50` or foreground stdout) and confirm all preflight checks pass:

- `[PREFLIGHT] yt-dlp OK`
- `[PREFLIGHT] ffmpeg OK`
- `[PREFLIGHT] ffprobe OK`
- `[PREFLIGHT] Database OK (SQLite / Prisma)`
- `Bot #0 (@...) started successfully and is ready!`

If `[PREFLIGHT] Database check FAILED` appears, run `npx prisma db push` and restart.
