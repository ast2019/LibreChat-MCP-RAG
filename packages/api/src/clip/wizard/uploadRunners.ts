import { execFile } from 'node:child_process';
import type { UploadRunners, VideoProbe } from './upload';

type ExecFile = typeof execFile;

export interface FfmpegRunnerOptions {
  /** Path to ffmpeg; `ffmpeg` on PATH when absent */
  ffmpegPath?: string;
  /** Path to ffprobe; `ffprobe` on PATH when absent */
  ffprobePath?: string;
  /** Replaces `child_process.execFile` (tests) */
  exec?: ExecFile;
}

/** Where the binaries are, from the environment (CLIP_FFMPEG_PATH, CLIP_FFPROBE_PATH). */
export function ffmpegPathsFromEnv(env: Record<string, string | undefined>): {
  ffmpegPath?: string;
  ffprobePath?: string;
} {
  return {
    ...(env.CLIP_FFMPEG_PATH ? { ffmpegPath: env.CLIP_FFMPEG_PATH } : {}),
    ...(env.CLIP_FFPROBE_PATH ? { ffprobePath: env.CLIP_FFPROBE_PATH } : {}),
  };
}

/** The proxy: 720p at most (never upscaled), 30 fps, H.264, no original audio. */
export function proxyArgs(input: string, output: string, maxSeconds: number): string[] {
  return [
    '-nostdin',
    '-y',
    '-v',
    'error',
    '-t',
    String(maxSeconds + 1),
    '-i',
    input,
    '-map',
    '0:v:0',
    '-an',
    '-sn',
    '-dn',
    '-vf',
    "scale=-2:'min(720,ih)',fps=30",
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '23',
    '-pix_fmt',
    'yuv420p',
    '-threads',
    '2',
    '-movflags',
    '+faststart',
    output,
  ];
}

export function probeArgs(file: string): string[] {
  return ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file];
}

/** The probe result from ffprobe's JSON; null when there is no picture track. */
export function parseProbe(json: string): VideoProbe | null {
  let data: {
    streams?: Array<Record<string, unknown>>;
    format?: { duration?: string | number };
  };
  try {
    data = JSON.parse(json);
  } catch {
    return null;
  }
  const video = (data.streams ?? []).find((stream) => stream.codec_type === 'video');
  if (!video) {
    return null;
  }
  const raw = Number(data.format?.duration ?? video.duration);
  const width = Number(video.width);
  const height = Number(video.height);
  if (!Number.isFinite(raw) || raw <= 0 || !(width > 0) || !(height > 0)) {
    return null;
  }
  return {
    durationSec: raw,
    codec: typeof video.codec_name === 'string' ? video.codec_name : 'unknown',
    width,
    height,
  };
}

/** ffprobe and ffmpeg with fixed arguments and no shell; the file paths are made by the server. */
export function createFfmpegRunners(options: FfmpegRunnerOptions): UploadRunners {
  const exec = options.exec ?? execFile;
  const ffmpeg = options.ffmpegPath ?? 'ffmpeg';
  const ffprobe = options.ffprobePath ?? 'ffprobe';
  const run = (bin: string, args: string[], timeoutSec: number): Promise<string> =>
    new Promise((resolve, reject) => {
      exec(
        bin,
        args,
        { timeout: timeoutSec * 1000, maxBuffer: 8 * 1024 * 1024, windowsHide: true, shell: false },
        (error, stdout) => (error ? reject(error) : resolve(String(stdout))),
      );
    });
  return {
    probe: async (file, timeoutSec) => parseProbe(await run(ffprobe, probeArgs(file), timeoutSec)),
    convert: async (input, output, maxSeconds, timeoutSec) => {
      await run(ffmpeg, proxyArgs(input, output, maxSeconds), timeoutSec);
    },
  };
}
