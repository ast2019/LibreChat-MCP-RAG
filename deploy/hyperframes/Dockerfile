# HiveGPT effects render worker (clip engines map, phase 4): renders vetted Persian/RTL templates
# with JSON props to MP4 and mixes in the narration and music the api sends.
# Build from the repository root (fonts and music come from the storyboard worker's folder):
#   docker build -f deploy/hyperframes/Dockerfile -t hivegpt-hyperframes .
# Runs with no network at all: GSAP, fonts, the map data, the music and the browser are in the
# image, and the CLI's telemetry, update check and auto-install are switched off.
# HyperFrames needs Node 22.19 or newer; the storyboard worker stays on Node 20.
FROM node:22-bookworm-slim

# Shared libraries chrome-headless-shell needs (the same set Debian's chromium pulls in), plus
# ffmpeg/ffprobe for joining scenes and mixing audio. Chromium itself is not installed: the
# HyperFrames CLI renders with its own verified chrome-headless-shell, fetched below at build time.
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    ca-certificates \
    ffmpeg \
    fontconfig \
    fonts-noto-core \
    libasound2 \
    libatk-bridge2.0-0 \
    libatk1.0-0 \
    libatspi2.0-0 \
    libcups2 \
    libdbus-1-3 \
    libdrm2 \
    libgbm1 \
    libglib2.0-0 \
    libnspr4 \
    libnss3 \
    libx11-6 \
    libx11-xcb1 \
    libxcb1 \
    libxcomposite1 \
    libxdamage1 \
    libxext6 \
    libxfixes3 \
    libxkbcommon0 \
    libxrandr2 \
  && rm -rf /var/lib/apt/lists/* \
  && node -e "const [a,b]=process.versions.node.split('.').map(Number); if (a<22||(a===22&&b<19)) { console.error('Node 22.19+ required, got '+process.version); process.exit(1) }"

WORKDIR /app
COPY deploy/hyperframes/package.json deploy/hyperframes/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

# The only network use: download the CLI's browser into the image, then record its path.
ENV HOME=/opt/hf \
  HYPERFRAMES_NO_TELEMETRY=1 \
  HYPERFRAMES_NO_UPDATE_CHECK=1 \
  HYPERFRAMES_NO_AUTO_INSTALL=1 \
  HYPERFRAMES_NO_OPTIONAL_INSTALL=1 \
  DO_NOT_TRACK=1
RUN mkdir -p /opt/hf \
  && node_modules/.bin/hyperframes browser ensure \
  && ln -s "$(node_modules/.bin/hyperframes browser path | tail -n 1)" /opt/hf/chrome-headless-shell \
  && /opt/hf/chrome-headless-shell --version \
  && chown -R node:node /opt/hf

COPY deploy/hyperframes/src ./src
COPY deploy/hyperframes/templates ./templates
COPY deploy/hyperframes/upstream-audit.json deploy/hyperframes/LICENSES.md ./
COPY deploy/remotion/public/fonts/Vazirmatn-Regular.ttf deploy/remotion/public/fonts/Vazirmatn-Bold.ttf deploy/remotion/public/fonts/Vazirmatn-Black.ttf deploy/remotion/public/fonts/Vazirmatn-OFL.txt ./fonts/
COPY deploy/remotion/public/music ./music

ENV NODE_ENV=production \
  PORT=3300 \
  HYPERFRAMES_BROWSER_PATH=/opt/hf/chrome-headless-shell \
  HYPERFRAMES_HOME=/tmp \
  HF_FONT_DIR=/app/fonts \
  HF_MUSIC_DIR=/app/music \
  PRODUCER_RESTRICT_PAGE_NETWORK=true

USER node
EXPOSE 3300
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3300)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "src/server.mjs"]
