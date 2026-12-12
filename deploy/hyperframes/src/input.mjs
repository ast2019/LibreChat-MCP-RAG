/**
 * Validates `POST /jobs`. The body may hold only the fields below; anything else (an `html`
 * field, a script, a URL) is refused with 422 before a job exists. Each scene names a vetted
 * template id and gives JSON props, which are checked against that template's declaration.
 */
import { PropsError, validateProps } from './catalog.mjs';

export const ASPECT_RATIOS = ['9:16', '4:5', '1:1', '16:9'];
export const MUSIC_TRACKS = ['ambient', 'pulse', 'cinematic', 'lofi', 'uplift', 'suspense', 'playful', 'warm'];
export const AUDIO_MIME = new Map([
  ['audio/mpeg', 'mp3'],
  ['audio/mp3', 'mp3'],
  ['audio/wav', 'wav'],
  ['audio/x-wav', 'wav'],
  ['audio/mp4', 'm4a'],
  ['audio/x-m4a', 'm4a'],
  ['audio/ogg', 'ogg'],
  ['audio/webm', 'webm'],
]);
export const MAX_SCENES = 30;
export const HARD_MAX_DURATION_SEC = 300;
const ASSET_ID = /^[A-Za-z0-9_-]{1,40}$/;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const TOP = new Set(['scenes', 'aspectRatio', 'shortSide', 'captions', 'lang', 'music', 'assets', 'audio', 'maxDurationSec', 'timeoutMs']);
const SCENE = new Set(['template', 'props', 'durationSec', 'narration']);

export class InputError extends Error {
  constructor(problems, code = 'invalid_input') {
    super(problems.join('; '));
    this.code = code;
    this.status = 422;
    this.errors = problems.slice(0, 10);
  }
}

const isObj = (v) => v != null && typeof v === 'object' && !Array.isArray(v);

/**
 * Returns the normalized job input or throws InputError. `catalog` is the worker's vetted
 * templates; `allow` (optional) narrows them (HYPERFRAMES_TEMPLATES).
 */
export function parseJob(body, { catalog, allow, maxDurationSec = HARD_MAX_DURATION_SEC }) {
  const problems = [];
  if (!isObj(body)) throw new InputError(['body must be a JSON object']);
  for (const key of Object.keys(body)) if (!TOP.has(key)) problems.push(`${key}: unknown field`);
  if (!Array.isArray(body.scenes) || body.scenes.length === 0 || body.scenes.length > MAX_SCENES) {
    problems.push(`scenes: 1 to ${MAX_SCENES} scenes`);
  }
  if (problems.length) throw new InputError(problems);
  const scenes = [];
  body.scenes.forEach((scene, i) => {
    const at = `scenes[${i}]`;
    if (!isObj(scene)) {
      problems.push(`${at}: must be an object`);
      return;
    }
    for (const key of Object.keys(scene)) if (!SCENE.has(key)) problems.push(`${at}.${key}: unknown field`);
    const template = typeof scene.template === 'string' ? catalog.get(scene.template) : undefined;
    if (!template || (allow && !allow.has(template.id))) {
      problems.push(`${at}.template: not an allowed template`);
      return;
    }
    const sec = Number(scene.durationSec);
    if (!Number.isFinite(sec) || sec < 1 || sec > 60) problems.push(`${at}.durationSec: 1 to 60`);
    if (scene.narration != null && (typeof scene.narration !== 'string' || scene.narration.length > 1200)) {
      problems.push(`${at}.narration: a string of at most 1200 characters`);
    }
    const narration = typeof scene.narration === 'string' ? scene.narration.trim() : '';
    let raw = isObj(scene.props) ? { ...scene.props } : scene.props;
    /** A captions template shows the narration when the planner left its text empty */
    if (template.narrationProp && isObj(raw) && !String(raw[template.narrationProp] ?? '').trim()) {
      if (narration) raw[template.narrationProp] = narration.slice(0, 600);
      else delete raw[template.narrationProp];
    }
    try {
      const props = validateProps(template, raw);
      scenes.push({ template, props, durationSec: Math.min(60, Math.max(template.minSec ?? 1, sec || 6)), narration });
    } catch (error) {
      if (!(error instanceof PropsError)) throw error;
      for (const p of error.problems) problems.push(`${at}.props.${p}`);
    }
  });
  const aspectRatio = ASPECT_RATIOS.includes(body.aspectRatio) ? body.aspectRatio : '9:16';
  const shortSide = Math.min(1080, Math.max(360, Math.round(Number(body.shortSide) || 720)));
  const assets = {};
  if (body.assets != null) {
    if (!isObj(body.assets)) problems.push('assets: must be an object');
    else {
      for (const [id, asset] of Object.entries(body.assets)) {
        if (!ASSET_ID.test(id) || !isObj(asset)) {
          problems.push(`assets.${id}: bad asset`);
          continue;
        }
        if (asset.kind !== 'audio' || !AUDIO_MIME.has(asset.mime) || typeof asset.base64 !== 'string' || !BASE64.test(asset.base64)) {
          problems.push(`assets.${id}: only base64 audio is accepted`);
          continue;
        }
        assets[id] = { mime: asset.mime, base64: asset.base64 };
      }
    }
  }
  const audioRaw = isObj(body.audio) ? body.audio : { mode: 'none' };
  const mode = ['none', 'scenes', 'upload'].includes(audioRaw.mode) ? audioRaw.mode : null;
  if (!mode) problems.push('audio.mode: none, scenes or upload');
  let lines = [];
  if (mode === 'scenes') {
    if (!isObj(audioRaw.lines)) problems.push('audio.lines: must map scene indexes to audio assets');
    else {
      for (const [key, value] of Object.entries(audioRaw.lines)) {
        const index = Number(key);
        const parts = Array.isArray(value) ? value : [value];
        if (!Number.isInteger(index) || index < 0 || index >= body.scenes.length || parts.length === 0 || parts.length > 8 || !parts.every((p) => typeof p === 'string' && assets[p])) {
          problems.push(`audio.lines.${key}: must name audio assets of a scene`);
          continue;
        }
        lines.push({ index, parts });
      }
      lines.sort((a, b) => a.index - b.index);
    }
  }
  if (mode === 'upload' && !(typeof audioRaw.asset === 'string' && assets[audioRaw.asset])) {
    problems.push('audio.asset: must name an audio asset');
  }
  let music;
  if (body.music != null) {
    if (!isObj(body.music) || (body.music.track !== 'none' && !MUSIC_TRACKS.includes(body.music.track))) problems.push('music: { track, volume?, duck? }');
    else if (body.music.track !== 'none') {
      const num = (v, d) => (typeof v === 'number' && v >= 0 && v <= 1 ? v : d);
      music = { track: body.music.track, volume: num(body.music.volume, 0.22), duck: num(body.music.duck, 0.72) };
    }
  }
  if (problems.length) throw new InputError(problems);
  const limit = Math.min(HARD_MAX_DURATION_SEC, Math.max(5, Number(body.maxDurationSec) || maxDurationSec), maxDurationSec);
  const total = scenes.reduce((s, x) => s + x.durationSec, 0);
  if (total > limit + 0.05) throw new InputError([`the scenes come to ${Math.round(total)}s but the limit is ${limit}s`], 'narration_too_long');
  return {
    scenes,
    aspectRatio,
    shortSide,
    captions: body.captions === true,
    lang: body.lang === 'en' ? 'en' : 'fa',
    music,
    assets,
    audio: { mode, lines, asset: mode === 'upload' ? audioRaw.asset : undefined },
    maxDurationSec: limit,
  };
}

/** Words of a text spread over [startSec, endSec] by character count: [[word, start, end], ...]. */
export function spreadWords(text, startSec, endSec) {
  const words = String(text ?? '').split(/\s+/).filter(Boolean);
  const total = words.reduce((s, w) => s + [...w].length, 0);
  if (!words.length || !total || !(endSec > startSec)) return [];
  let used = 0;
  const span = endSec - startSec;
  return words.map((w) => {
    const s = startSec + (used / total) * span;
    used += [...w].length;
    return [w, Math.round(s * 100) / 100, Math.round((startSec + (used / total) * span) * 100) / 100];
  });
}
