# HiveGPT motion studio worker: renders storyboard clips for the api as background jobs
# (one job at a time by default; each job's frame concurrency follows the container's CPUs).
# Base is Debian bookworm. Fonts (Vazirmatn, Inter), music and icons ship with the app in
# public/ and node_modules, so rendering needs no network except Edge TTS.
# Build from the repository root: Vazirmatn and the music come from the shared folder
# deploy/clip-assets (also used by the effects worker) and land in public/, the path the worker
# reads at run time.
#   docker build -f deploy/remotion/Dockerfile -t hivegpt-remotion .
FROM node:20-bookworm-slim

# src/tts.py calls this version's edge_tts.Communicate(boundary="WordBoundary"); the check
# after COPY src fails the build when the two drift (scripts/check_tts_api.py).
ARG EDGE_TTS_VERSION=7.3.1

RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    chromium \
    fonts-noto-color-emoji \
    fonts-noto-core \
    ffmpeg \
    python3 \
    python3-pip \
    ca-certificates \
    fontconfig \
  && pip3 install --no-cache-dir --break-system-packages edge-tts==${EDGE_TTS_VERSION} \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY deploy/remotion/package.json deploy/remotion/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
  && npm cache clean --force

COPY deploy/remotion/tsconfig.json ./
COPY deploy/remotion/public ./public
COPY deploy/clip-assets/fonts ./public/fonts
COPY deploy/clip-assets/music ./public/music
COPY deploy/remotion/music ./music
COPY deploy/remotion/src ./src
COPY deploy/remotion/scripts/check_tts_api.py deploy/remotion/scripts/edge-tts-api.json deploy/remotion/scripts/fetch-music.mjs deploy/remotion/scripts/musicManifest.mjs ./scripts/
# Third party CC0/PD tracks (manifest origin "fetched"): sha256-verified, loudnorm -16 LUFS, faded out.
# Does nothing while every track is the synthesised one.
RUN node scripts/fetch-music.mjs
RUN python3 scripts/check_tts_api.py --version "${EDGE_TTS_VERSION}" --require-live

ENV NODE_ENV=production \
  PORT=3200 \
  REMOTION_MAX_CONCURRENT=1 \
  REMOTION_GL=angle \
  REMOTION_TTS_PYTHON=python3 \
  PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium \
  REMOTION_BROWSER_EXECUTABLE=/usr/bin/chromium

EXPOSE 3200
CMD ["node", "src/server.mjs"]
