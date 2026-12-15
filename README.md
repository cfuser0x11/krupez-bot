<p align="center">
  <a href="https://github.com/cfuser0x11/krupez-bot">
    <img src="assets/krupez-vector.svg" width="300" alt="Krupez Bot" />
  </a>
</p>

<h1 align="center">Krupez Bot</h1>

<p align="center">
  A high-speed, multi-instance Telegram bot daemon for downloading videos, audio tracks, photos, and media albums from YouTube, TikTok, Instagram, Twitter/X, Spotify, Yandex Music, VK, Reddit, Pinterest, and 15+ other platforms.
</p>

<p align="center">
  <a href="https://github.com/cfuser0x11/krupez-bot/actions/workflows/ci.yml"><img src="https://github.com/cfuser0x11/krupez-bot/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="License: MIT" /></a>
  <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/Node.js-20%E2%80%9323-339933?logo=node.js&logoColor=white" alt="Node.js" /></a>
  <a href="https://www.typescriptlang.org/"><img src="https://img.shields.io/badge/TypeScript-5.5-3178C6?logo=typescript&logoColor=white" alt="TypeScript" /></a>
</p>

<p align="center">
  Built with <b>Node.js</b>, <b>TypeScript</b>, <b>Telegraf</b>, <b>Prisma ORM (SQLite)</b>, <b>yt-dlp</b>, and <b>FFmpeg</b>.
</p>

---

## Table of Contents

- [Features](#features)
- [Modular Architecture](#modular-architecture)
- [Requirements](#requirements)
- [Quick Start (Docker)](#quick-start-docker)
- [Manual Installation](#manual-installation)
- [Configuration (`.env`)](#configuration-env)
- [Bot Commands & Inline Mode](#bot-commands--inline-mode)
- [Logging Levels](#logging-levels)
- [License](#license)

---

## Features

- **Fast Platform Extractors:** Direct API/scraper modules for TikTok, Instagram, Twitter/X, Spotify, VK, OK.ru, Reddit, Pinterest, and more, with automatic `yt-dlp` fallback.
- **Multi-Bot Support:** Run multiple Telegram bot tokens simultaneously inside a single process (`MULTIPLE_TOKENS=true`).
- **Channel-Backed Caching:** Stores Telegram `file_id`s in SQLite via Prisma and shares cached media across multiple bot instances through a shared archive channel (`CHANNEL_ID`).
- **Dual Delivery Modes:**
  - **Direct & Group Chats:** Interactive commands (`/d`, `/ddd`, `/download`), per-platform mode selection (`video` / `audio` / `ask`), and `/settings` menu.
  - **Inline Query Mode:** Type `@botusername <link>` in any chat to share media directly or send albums to DMs.
- **Startup Preflight Checks:** Validates `yt-dlp`, `ffmpeg`/`ffprobe`, `CHANNEL_ID`, and Prisma/SQLite connectivity before launching bots.
- **Automatic Size & Temp Management:** Compresses videos over 44 MB to fit Telegram's 50 MB bot limit and cleans up temporary media/thumbnail files automatically.
- **Localization:** Built-in English (`en`), Russian (`ru`), and Cawaii (`_cwi`) UI modes.

---

## Modular Architecture

Platform extractors live in the [`krupez-modules`](https://github.com/cfuser0x11/krupez-modules) repository, mounted as a Git submodule at `src/apps/`.

At runtime, [`src/apps/index.ts`](src/apps/index.ts) dynamically scans the `apps/` directory and registers every valid module exporting `{ name, domains, download }`. Adding or removing a platform extractor does not require modifying core bot files.

---

## Requirements

- **Docker & Docker Compose** *(recommended)*, **or** for manual runs:
  - **Node.js** `20`–`23` (recommended: `22`)
  - **yt-dlp** placed at `bin/yt-dlp` (with executable permissions)
  - **FFmpeg** & **FFprobe** (`ffmpeg-static` is bundled; `ffprobe` in `PATH` is required for video metadata & >44 MB compression)
  - **Python 3** (runtime dependency for `yt-dlp`)

---

## Quick Start (Docker)

1. **Clone with submodules:**
   ```bash
   git clone --recursive https://github.com/cfuser0x11/krupez-bot.git
   cd krupez-bot
   ```

2. **Create `.env`** (see [Configuration](#configuration-env)).

3. **Build and start:**
   ```bash
   docker compose up -d --build
   ```

4. **Manage the container:**
   ```bash
   docker compose logs -f   # Follow live logs
   docker compose down      # Stop container
   ```

SQLite data (`./prisma`) and temporary downloads (`./downloads`) are persisted via Docker volumes.

---

## Manual Installation

1. **Clone with submodules:**
   ```bash
   git clone --recursive https://github.com/cfuser0x11/krupez-bot.git
   cd krupez-bot
   ```

2. **Install dependencies & initialize database:**
   ```bash
   npm ci
   npx prisma generate
   npx prisma db push
   ```

3. **Ensure executable binaries (Linux/macOS):**
   ```bash
   chmod +x bin/yt-dlp
   ```

4. **Build and run:**
   ```bash
   npm run build && npm start
   ```

   With verbose debug logging:
   ```bash
   npm run build && LOG_LEVEL=debug npm start
   ```

---

## Configuration (`.env`)

Create a `.env` file in the project root:

```env
# Primary Bot Token (required)
BOT_TOKEN="123456789:ABCdefGHIjklMNOpqrsTUVwxyZ"

# Multi-Bot Mode (optional)
MULTIPLE_TOKENS="false"
# BOT_TOKEN_1="token1"
# BOT_TOKEN_2="token2"

# Archive Media Channel / Group (for caching file_ids & cross-bot sharing)
CHANNEL_ID="-1001234567890"

# Additional chat/channel IDs to ignore (comma-separated; CHANNEL_ID is ignored automatically)
BLOCKED_CHAT_IDS=""

# Fallback Bot Username for "via" links
BOT_USERNAME="krupezbot"

# Logging level: debug | info | warn | error | silent
LOG_LEVEL="info"
```

---

## Bot Commands & Inline Mode

| Command | Scope | Description |
| :--- | :--- | :--- |
| `/start` | Private | Initialize user profile and show welcome message |
| `/menu`, `/settings` | Private | Open interactive settings (language, platform modes, audio/video quality, system toggles) |
| `/download <url>` | All chats | Download media using the user's configured platform mode |
| `/d <url>` | All chats | Force **audio** download mode |
| `/ddd <url>` | All chats | Force **video** download mode |
| `/info` | All chats | Display `yt-dlp`, `ffmpeg`, `telegraf`, `prisma` versions and loaded modules |
| `/clear` | Private | Delete recent messages in the private chat |

> [!NOTE]
> In groups and channels, `/d`, `/ddd`, and `/download` command messages are automatically deleted after processing. In private chats, simply pasting a link starts the download.

### Inline Mode

Type the bot username followed by a supported link in any chat:

```text
@krupezbot https://tiktok.com/...
```

---

## Logging Levels

| Level | Output |
| :--- | :--- |
| `debug` | All Telegram updates, outbound API payloads, `yt-dlp` stdout/stderr, cache checks, and execution steps |
| `info` *(default)* | Startup preflight checks, bot readiness, warnings, and errors |
| `warn` | Warnings and errors only |
| `error` | Critical errors only |
| `silent` | Disables console output |

---

## License

Distributed under the **MIT License**. See [LICENSE](LICENSE) for details.
