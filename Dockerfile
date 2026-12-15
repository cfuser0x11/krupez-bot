FROM node:22-bookworm-slim

WORKDIR /app

# Install system runtime dependencies: ffmpeg/ffprobe, python3 (for yt-dlp), curl, ca-certificates, git (for spdl)
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    python3 \
    curl \
    ca-certificates \
    git \
    && rm -rf /var/lib/apt/lists/*

# Install yt-dlp binary into /app/bin/yt-dlp
RUN mkdir -p /app/bin && \
    curl -L https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o /app/bin/yt-dlp && \
    chmod +x /app/bin/yt-dlp

# Install Node dependencies & generate Prisma Client
COPY package.json package-lock.json prisma.config.ts ./
COPY prisma ./prisma
RUN npm ci && npx prisma generate

# Copy source (including src/apps submodule) and build TypeScript
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

RUN mkdir -p /app/downloads

CMD ["sh", "-c", "npx prisma db push && node dist/index.js"]
