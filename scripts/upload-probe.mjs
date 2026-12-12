#!/usr/bin/env node
/**
 * Runs the clip video-upload pipeline (stream to disk, ffprobe, 720p proxy, quota) with the real
 * ffmpeg and ffprobe of the machine it runs on. Use it on production, or anywhere the two
 * binaries exist, to check the 200 MB and 3 minute limits for real. Needs `npm run build:api`.
 *
 *   CLIP_FFMPEG_PATH=/usr/bin/ffmpeg CLIP_FFPROBE_PATH=/usr/bin/ffprobe \
 *   node scripts/upload-probe.mjs --seconds 180 --mbps 9.5          # makes a synthetic video
 *   node scripts/upload-probe.mjs --file ./clip.mp4 [--json]        # probes your own file
 *
 * Options: --seconds N (default 10), --mbps N (synthetic bitrate, default 2), --max-mb N (default
 * 200), --max-seconds N (default 180). Files go to a temp directory that is removed at the end.
 * Prints the stored size, length and size/rss figures; exit code 1 when the upload is refused
 * (the refusal message is printed, which is the expected outcome for 201 MB or 181 s inputs).
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createReadStream } from 'node:fs';
import { createRequire } from 'node:module';

const { createFfmpegRunners, createUploadService, ffmpegPathsFromEnv } = createRequire(
  import.meta.url,
)('@librechat/api');

const argv = process.argv.slice(2);
const option = (name, fallback) => {
  const at = argv.indexOf(`--${name}`);
  return at >= 0 && argv[at + 1] ? argv[at + 1] : fallback;
};
const asJson = argv.includes('--json');
const paths = ffmpegPathsFromEnv(process.env);
const ffmpeg = paths.ffmpegPath ?? 'ffmpeg';
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'upload-probe-'));
const log = (...parts) => (asJson ? undefined : console.log(...parts));

try {
  let input = option('file');
  if (!input) {
    const seconds = Number(option('seconds', 10));
    const mbps = Number(option('mbps', 2));
    input = path.join(work, 'synthetic.mp4');
    log(`making a ${seconds}s synthetic video at ${mbps} Mbit/s ...`);
    execFileSync(
      ffmpeg,
      [
        '-v',
        'error',
        '-y',
        '-f',
        'lavfi',
        '-i',
        `testsrc2=size=1920x1080:rate=30`,
        '-t',
        String(seconds),
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-b:v',
        `${mbps}M`,
        '-minrate',
        `${mbps}M`,
        '-maxrate',
        `${mbps}M`,
        '-bufsize',
        `${mbps * 2}M`,
        '-x264-params',
        'nal-hrd=cbr:force-cfr=1',
        '-pix_fmt',
        'yuv420p',
        input,
      ],
      { stdio: 'inherit' },
    );
  }
  const size = fs.statSync(input).size;
  log(`input: ${(size / 1024 / 1024).toFixed(1)} MB`);
  const settings = {
    enabled: true,
    maxUploadMb: Number(option('max-mb', 200)),
    maxSeconds: Number(option('max-seconds', 180)),
    userQuotaMb: 2000,
    maxUploadsPerUser: 20,
    ttlHours: 72,
    dir: path.join(work, 'clip-assets'),
    maxConversions: 2,
    timeoutSec: 900,
  };
  const service = createUploadService({ runners: createFfmpegRunners(paths) });
  let peakRss = 0;
  const timer = setInterval(() => (peakRss = Math.max(peakRss, process.memoryUsage().rss)), 50);
  const startRss = process.memoryUsage().rss;
  const started = Date.now();
  const result = await service.ingest(settings, 'probe_user', createReadStream(input));
  clearInterval(timer);
  const report = {
    ...result,
    inputMb: Math.round((size / 1024 / 1024) * 10) / 10,
    seconds: Math.round((Date.now() - started) / 100) / 10,
    rssGrowthMb: Math.round(((Math.max(peakRss, startRss) - startRss) / 1024 / 1024) * 10) / 10,
  };
  if (result.ok) {
    report.outputMb = Math.round((result.bytes / 1024 / 1024) * 10) / 10;
  }
  console.log(asJson ? JSON.stringify(report) : report);
  process.exitCode = result.ok ? 0 : 1;
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
