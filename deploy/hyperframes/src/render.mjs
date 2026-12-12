/**
 * Renders the scenes of one job: each scene is a vetted template rendered to a silent MP4 by the
 * HyperFrames CLI from a temporary project (template, shared runtime, local GSAP, local fonts and
 * a props file). The scene files are then joined and the narration and music mixed in by ffmpeg.
 * Every child process runs in its own process group so a cancel or timeout kills Chrome as well.
 */
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT, SHARED_DIR, declaredVariables } from './catalog.mjs';

const FONT_FILES = ['Vazirmatn-Regular.ttf', 'Vazirmatn-Bold.ttf', 'Vazirmatn-Black.ttf', 'Vazirmatn-OFL.txt'];
export const FPS = 30;

export function fontDir(env = process.env) {
  const candidates = [env.HF_FONT_DIR, path.join(ROOT, 'fonts'), path.join(ROOT, '..', 'remotion', 'public', 'fonts')];
  return candidates.find((d) => d && FONT_FILES.every((f) => existsSync(path.join(d, f))));
}

export function musicDir(env = process.env) {
  const candidates = [env.HF_MUSIC_DIR, path.join(ROOT, 'music'), path.join(ROOT, '..', 'remotion', 'public', 'music')];
  return candidates.find((d) => d && existsSync(d));
}

export function gsapFile() {
  const p = path.join(ROOT, 'node_modules', 'gsap', 'dist', 'gsap.min.js');
  return existsSync(p) ? p : undefined;
}

export const ffmpegBin = (env = process.env) => env.HYPERFRAMES_FFMPEG_PATH || 'ffmpeg';
export const ffprobeBin = (env = process.env) => env.HYPERFRAMES_FFPROBE_PATH || 'ffprobe';

function hyperframesBin() {
  const bin = path.join(ROOT, 'node_modules', '.bin', 'hyperframes');
  return existsSync(bin) ? bin : 'hyperframes';
}

/** Width and height for an aspect ratio at a short side (the Remotion worker's rule). */
export function dimensionsFor(aspect, shortSide = 720) {
  const even = (n) => Math.round(n / 2) * 2;
  switch (aspect) {
    case '16:9':
      return { width: even((shortSide * 16) / 9), height: shortSide };
    case '1:1':
      return { width: shortSide, height: shortSide };
    case '4:5':
      return { width: shortSide, height: even((shortSide * 5) / 4) };
    default:
      return { width: shortSide, height: even((shortSide * 16) / 9) };
  }
}

/**
 * The template's HTML with the size and length filled in. Only numbers the worker computed are
 * written; props never enter the HTML (they go to the variables file).
 */
export function fillTemplate(html, { width, height, durationSec }) {
  const n = (v) => String(Number(v));
  const declared = declaredVariables(html);
  const json = JSON.stringify([...declared, ...RESERVED_VARIABLES])
    .replace(/'/g, '\\u0027')
    .replace(/&/g, '\\u0026')
    .replace(/</g, '\\u003c');
  return html
    .replace(/data-composition-variables='[^']*'/, `data-composition-variables='${json}'`)
    .replaceAll('{{W}}', n(width))
    .replaceAll('{{H}}', n(height))
    .replaceAll('{{DUR}}', n(durationSec));
}

/** Declared for the strict variable check; set by the worker only (`hf*` keys are refused in props). */
export const RESERVED_VARIABLES = [
  { id: 'hfDur', label: 'Scene seconds', type: 'number', default: 6 },
  { id: 'hfCaptions', label: 'Caption band', type: 'number', default: 0 },
  { id: 'hfWords', label: 'Caption words', type: 'string', default: '[]' },
];

/** The CLI must never reach the network: no telemetry, no update check, no browser download. */
export function renderEnv(env = process.env) {
  return {
    ...env,
    HYPERFRAMES_NO_TELEMETRY: '1',
    HYPERFRAMES_NO_UPDATE_CHECK: '1',
    HYPERFRAMES_NO_AUTO_INSTALL: '1',
    HYPERFRAMES_NO_OPTIONAL_INSTALL: '1',
    DO_NOT_TRACK: '1',
    HYPERFRAMES_SKIP_SKILLS: '1',
    HYPERFRAMES_NO_PREVIEW_DISCOVERY: '1',
    PRODUCER_RESTRICT_PAGE_NETWORK: 'true',
    HOME: env.HYPERFRAMES_HOME || env.HOME || '/tmp',
  };
}

/** Writes the temporary project of one scene and returns its folder. */
export function prepareScene({ template, props, durationSec, size, captions, words, dir, fonts = fontDir(), gsap = gsapFile() }) {
  if (!fonts) throw new Error('Vazirmatn fonts not found (set HF_FONT_DIR)');
  if (!gsap) throw new Error('gsap is not installed');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'index.html'), fillTemplate(template.html, { ...size, durationSec }));
  mkdirSync(path.join(dir, 'vendor'));
  cpSync(gsap, path.join(dir, 'vendor', 'gsap.min.js'));
  cpSync(SHARED_DIR, path.join(dir, 'shared'), { recursive: true });
  for (const extra of template.files ?? []) {
    cpSync(path.join(SHARED_DIR, '..', template.id, extra), path.join(dir, extra));
  }
  mkdirSync(path.join(dir, 'fonts'));
  for (const f of FONT_FILES) cpSync(path.join(fonts, f), path.join(dir, 'fonts', f));
  writeFileSync(path.join(dir, 'hyperframes.json'), JSON.stringify({ paths: { blocks: 'compositions', components: 'compositions/components', assets: 'assets' } }));
  writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ id: 'scene', name: 'scene' }));
  const variables = {
    ...props,
    hfDur: durationSec,
    hfCaptions: captions ? 1 : 0,
    hfWords: JSON.stringify(words ?? []),
  };
  writeFileSync(path.join(dir, 'props.json'), JSON.stringify(variables));
  return dir;
}

/** Runs a command in its own process group; abort kills the whole group. */
export function run(cmd, args, { signal, env = process.env, timeoutMs } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    let killed = null;
    const kill = (why) => {
      if (killed) return;
      killed = why;
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {
        child.kill('SIGKILL');
      }
    };
    const onAbort = () => kill('aborted');
    signal?.addEventListener('abort', onAbort, { once: true });
    const timer = timeoutMs ? setTimeout(() => kill('timeout'), timeoutMs) : null;
    child.stdout.on('data', (d) => {
      out = (out + d).slice(-8000);
    });
    child.stderr.on('data', (d) => {
      err = (err + d).slice(-8000);
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      if (killed) {
        reject(Object.assign(new Error(`${path.basename(cmd)} ${killed}`), { code: killed === 'timeout' ? 'timeout' : 'cancelled' }));
      } else if (code !== 0) {
        reject(Object.assign(new Error(`${path.basename(cmd)} exited ${code}`), { stderr: err, stdout: out }));
      } else {
        resolve({ stdout: out, stderr: err });
      }
    });
  });
}

/** One scene project to a silent MP4. */
export async function renderScene(dir, out, { signal, quality = 'standard', env = process.env, timeoutMs } = {}) {
  const args = [
    'render',
    dir,
    '--output',
    out,
    '--quality',
    quality,
    '--fps',
    String(FPS),
    '--variables-file',
    path.join(dir, 'props.json'),
    '--strict-variables',
    '--refuse-outside-files',
  ];
  return run(hyperframesBin(), args, { signal, env: renderEnv(env), timeoutMs });
}

/** Seconds of an audio or video file, or null when ffprobe cannot read it. */
export async function probeSec(file, { env = process.env, signal } = {}) {
  try {
    const { stdout } = await run(ffprobeBin(env), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file], { env, signal, timeoutMs: 30_000 });
    const sec = Number(stdout.trim());
    return Number.isFinite(sec) && sec > 0 ? sec : null;
  } catch {
    return null;
  }
}

/**
 * ffmpeg arguments that join the scene files and mix the narration (each part at its start
 * second) and the looped music (lowered by `duck` while narration plays). Pure, for tests.
 */
export function mixArgs({ list, totalSec, narration = [], music, out }) {
  const args = ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', list];
  const filters = [];
  const mixes = [];
  narration.forEach((part, i) => {
    args.push('-i', part.file);
    const ms = Math.max(0, Math.round(part.atSec * 1000));
    filters.push(`[${i + 1}:a]aresample=48000,adelay=${ms}|${ms}[n${i}]`);
    mixes.push(`[n${i}]`);
  });
  if (music) {
    args.push('-stream_loop', '-1', '-i', music.file);
    const index = narration.length + 1;
    const ranges = narration.map((p) => `between(t,${p.atSec.toFixed(2)},${(p.atSec + p.sec).toFixed(2)})`);
    const duck = ranges.length ? `,volume=${(1 - (music.duck ?? 0.72)).toFixed(3)}:enable='${ranges.join('+')}'` : '';
    const fadeAt = Math.max(0, totalSec - 1.5).toFixed(2);
    filters.push(`[${index}:a]aresample=48000,atrim=0:${totalSec.toFixed(2)},volume=${(music.volume ?? 0.22).toFixed(3)}${duck},afade=t=out:st=${fadeAt}:d=1.5[m]`);
    mixes.push('[m]');
  }
  if (mixes.length > 0) {
    filters.push(`${mixes.join('')}amix=inputs=${mixes.length}:normalize=0:duration=longest,atrim=0:${totalSec.toFixed(2)}[a]`);
    args.push('-filter_complex', filters.join(';'), '-map', '0:v', '-map', '[a]', '-c:a', 'aac', '-b:a', '160k');
  } else {
    args.push('-map', '0:v');
  }
  args.push('-c:v', 'copy', '-t', totalSec.toFixed(2), '-movflags', '+faststart', out);
  return args;
}

export async function mix({ files, workDir, totalSec, narration, music, out, signal, env = process.env }) {
  const list = path.join(workDir, 'scenes.txt');
  writeFileSync(list, files.map((f) => `file '${f.replace(/'/g, "'\\''")}'`).join('\n') + '\n');
  await run(ffmpegBin(env), mixArgs({ list, totalSec, narration, music, out }), { signal, env, timeoutMs: 300_000 });
}
