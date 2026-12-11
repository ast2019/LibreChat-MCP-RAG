# HiveGPT HyperFrames render worker (phase 1 spike, not in docker-compose.yml yet).
# Build from the repository root so the Vazirmatn fonts of the remotion worker are in the context:
#   docker build -f deploy/hyperframes/Dockerfile -t hivegpt-hyperframes .
# Render with no network at all (acceptance criterion 5 of the map, not yet run):
#   docker run --rm --network none -v "$PWD/out:/out" hivegpt-hyperframes \
#     node scripts/render.mjs title spike/props/title.json /out/title.mp4 --quality standard
# HyperFrames needs Node 22.19 or newer; the remotion worker stays on Node 20, so this is its own image.
FROM node:22-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    chromium \
    ffmpeg \
    fonts-noto-core \
    ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && node -e "const [a,b]=process.versions.node.split('.').map(Number); if (a<22||(a===22&&b<19)) { console.error('Node 22.19+ required, got '+process.version); process.exit(1) }"

WORKDIR /app
COPY deploy/hyperframes/package.json deploy/hyperframes/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

COPY deploy/hyperframes/scripts ./scripts
COPY deploy/hyperframes/spike ./spike
COPY deploy/remotion/public/fonts/Vazirmatn-Regular.ttf deploy/remotion/public/fonts/Vazirmatn-Bold.ttf deploy/remotion/public/fonts/Vazirmatn-OFL.txt ./fonts/

# The CLI would otherwise download chrome-headless-shell on first render; the image has no network at run time.
ENV NODE_ENV=production \
  HYPERFRAMES_BROWSER_PATH=/usr/bin/chromium \
  HYPERFRAMES_NO_UPDATE_CHECK=1 \
  HYPERFRAMES_NO_TELEMETRY=1 \
  DO_NOT_TRACK=1 \
  HF_FONT_DIR=/app/fonts

USER node
CMD ["node", "scripts/render.mjs"]
