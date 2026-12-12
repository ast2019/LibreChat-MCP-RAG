/** Pure helpers of the voice listening-test harness (clip engines map, phase 1). No I/O. */
import { TEXTS } from './texts.mjs';

export const THRESHOLDS = { naturalness: 3.8, pronunciation: 4.0, misreadPer100: 2, preference: 0.6 };
export const ROUTES = ['A', 'B'];

export const wordCount = (text) => text.split(/\s+/).filter(Boolean).length;

/** Deterministic PRNG so a sheet can be rebuilt from its seed. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle(items, rand) {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Blind sheet. `samples`: [{voice, route: 'A'|'B'|'ref', textId, file}]. Every sample gets a random code;
 * the key (code -> voice, route, text) stays with the organiser. Each listener gets their own order.
 */
export function buildSheet(samples, listeners, seed = 1) {
  const rand = mulberry32(seed);
  const codes = new Set();
  const key = {};
  for (const s of samples) {
    let code;
    do code = `S${String(Math.floor(rand() * 9000) + 1000)}`;
    while (codes.has(code));
    codes.add(code);
    key[code] = { voice: s.voice, route: s.route, textId: s.textId, file: s.file };
  }
  const order = Object.keys(key);
  const rows = [];
  for (let l = 1; l <= listeners; l++) for (const code of shuffle(order, rand)) rows.push({ listener: `L${l}`, code });
  const pairs = [];
  const groups = new Map();
  for (const s of samples) {
    if (s.route === 'ref') continue;
    const k = `${s.voice}|${s.textId}`;
    groups.set(k, [...(groups.get(k) ?? []), s]);
  }
  for (const [k, group] of groups) {
    const a = group.find((s) => s.route === 'A');
    const b = group.find((s) => s.route === 'B');
    if (!a || !b) continue;
    const flip = rand() < 0.5;
    const [x, y] = flip ? [b, a] : [a, b];
    const code = (s) => Object.keys(key).find((c) => key[c].file === s.file);
    pairs.push({ pair: `P${pairs.length + 1}`, voice: k.split('|')[0], textId: k.split('|')[1], x: code(x), y: code(y) });
  }
  return { key, rows, pairs };
}

export const RATING_HEADER = 'listener,code,naturalness,pronunciation,similarity,misread_words';
export const PAIR_HEADER = 'listener,pair,prefers,reason';

export function ratingsCsv(rows) {
  return [RATING_HEADER, ...rows.map((r) => `${r.listener},${r.code},,,,`)].join('\n') + '\n';
}

export function pairsCsv(pairs, listeners) {
  const lines = [PAIR_HEADER];
  for (let l = 1; l <= listeners; l++) for (const p of pairs) lines.push(`L${l},${p.pair},,`);
  return lines.join('\n') + '\n';
}

/** Minimal CSV: commas and double quotes with "" escapes; no embedded newlines in quoted cells. */
export function parseCsv(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
  const cell = (line) => {
    const out = [];
    let cur = '';
    let q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (q) {
        if (c === '"' && line[i + 1] === '"') (cur += '"'), i++;
        else if (c === '"') q = false;
        else cur += c;
      } else if (c === '"') q = true;
      else if (c === ',') (out.push(cur), (cur = ''));
      else cur += c;
    }
    out.push(cur);
    return out;
  };
  const header = cell(lines[0]).map((h) => h.trim());
  return lines.slice(1).map((l) => Object.fromEntries(cell(l).map((v, i) => [header[i], v.trim()])));
}

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const num = (v) => (v === '' || v === undefined ? null : Number(v));

/**
 * Per voice and route: mean naturalness, pronunciation, similarity, misread words per 100 words and the pass
 * flags. Blank or non-numeric cells are skipped and counted, never read as zero.
 */
export function scoreRatings(ratings, key, texts = TEXTS) {
  const words = Object.fromEntries(texts.map((t) => [t.id, wordCount(t.text)]));
  const acc = new Map();
  let skipped = 0;
  for (const r of ratings) {
    const k = key[r.code];
    if (!k) {
      skipped++;
      continue;
    }
    const n = num(r.naturalness);
    const p = num(r.pronunciation);
    const s = num(r.similarity);
    const m = num(r.misread_words);
    if (![n, p, s].every((v) => v === null || (Number.isFinite(v) && v >= 1 && v <= 5)) || (m !== null && !(m >= 0))) {
      skipped++;
      continue;
    }
    if (n === null && p === null) {
      skipped++;
      continue;
    }
    const id = `${k.voice}|${k.route}`;
    const a = acc.get(id) ?? { voice: k.voice, route: k.route, n: [], p: [], s: [], misread: 0, words: 0 };
    if (n !== null) a.n.push(n);
    if (p !== null) a.p.push(p);
    if (s !== null) a.s.push(s);
    if (m !== null) {
      a.misread += m;
      a.words += words[k.textId] ?? 0;
    }
    acc.set(id, a);
  }
  const rows = [...acc.values()].map((a) => {
    const misreadPer100 = a.words ? (a.misread / a.words) * 100 : null;
    const row = {
      voice: a.voice,
      route: a.route,
      ratings: a.n.length,
      naturalness: mean(a.n),
      pronunciation: mean(a.p),
      similarity: mean(a.s),
      misreadPer100,
    };
    row.passes =
      row.route !== 'ref' &&
      row.naturalness !== null &&
      row.pronunciation !== null &&
      misreadPer100 !== null &&
      row.naturalness >= THRESHOLDS.naturalness &&
      row.pronunciation >= THRESHOLDS.pronunciation &&
      misreadPer100 < THRESHOLDS.misreadPer100;
    return row;
  });
  return { rows, skipped };
}

/** A/B preference per voice: share of valid votes for route A and B. */
export function scorePairs(votes, pairs, key) {
  const byPair = Object.fromEntries(pairs.map((p) => [p.pair, p]));
  const tally = new Map();
  for (const v of votes) {
    const p = byPair[v.pair];
    const pick = String(v.prefers).trim().toUpperCase();
    if (!p || !['X', 'Y'].includes(pick)) continue;
    const route = key[pick === 'X' ? p.x : p.y]?.route;
    if (!['A', 'B'].includes(route)) continue;
    const t = tally.get(p.voice) ?? { A: 0, B: 0 };
    t[route]++;
    tally.set(p.voice, t);
  }
  return Object.fromEntries([...tally].map(([voice, t]) => [voice, { ...t, shareA: t.A / (t.A + t.B), shareB: t.B / (t.A + t.B) }]));
}

/** The map's rule: pass thresholds first, then 60% preference, a tie goes to the cheaper route B. */
export function decide(rows, preferences = {}) {
  const voices = [...new Set(rows.map((r) => r.voice))];
  return Object.fromEntries(
    voices.map((voice) => {
      const a = rows.find((r) => r.voice === voice && r.route === 'A');
      const b = rows.find((r) => r.voice === voice && r.route === 'B');
      const pa = a?.passes ?? false;
      const pb = b?.passes ?? false;
      if (!pa && !pb) return [voice, { route: null, reason: 'both routes below the thresholds: drop the voice' }];
      if (pa && !pb) return [voice, { route: 'A', reason: 'only A passes' }];
      if (pb && !pa) return [voice, { route: 'B', reason: 'only B passes' }];
      const pref = preferences[voice];
      if (pref && pref.shareA >= THRESHOLDS.preference) return [voice, { route: 'A', reason: `both pass, A preferred by ${Math.round(pref.shareA * 100)}%` }];
      if (pref && pref.shareB >= THRESHOLDS.preference) return [voice, { route: 'B', reason: `both pass, B preferred by ${Math.round(pref.shareB * 100)}%` }];
      return [voice, { route: 'B', reason: 'both pass, no 60% preference: the cheaper route B' }];
    }),
  );
}
