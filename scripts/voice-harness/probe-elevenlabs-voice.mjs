#!/usr/bin/env node
/**
 * Does OpenRouter accept a custom ElevenLabs voice_id (clip engines map, phase 1, criterion 6)?
 *
 *   OPENROUTER_API_KEY=... ELEVENLABS_VOICE_ID=<id of a voice in YOUR ElevenLabs account> \
 *     node scripts/voice-harness/probe-elevenlabs-voice.mjs [--model elevenlabs/eleven-v4] [--json FILE]
 *
 * Two calls with the same short Persian text: a control with the catalogue voice "sarah" and the custom voice.
 * The control separates "the key or model does not work" from "the custom voice is refused". Without both
 * environment variables the script prints SKIPPED and exits 0. The key is never printed or written.
 * Result: accepted (HTTP 200 with audio), rejected (HTTP status and the provider's error code), or unknown.
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const TEXT = 'سلام، این یک آزمون کوتاه برای صدای فارسی است.';

export function classify(status, contentType, bytes, bodyText) {
  if (status === 200 && /^audio\//.test(contentType || '') && bytes > 1000) return { verdict: 'accepted', status, bytes };
  let code;
  try {
    const e = JSON.parse(bodyText)?.error;
    code = [e?.code, typeof e?.message === 'string' ? e.message.slice(0, 160) : undefined].filter(Boolean).join(': ');
  } catch {
    code = undefined;
  }
  if (status >= 400 && status < 500) return { verdict: 'rejected', status, detail: code };
  return { verdict: 'unknown', status, detail: code };
}

async function call({ base, key, model, voice, fetchFn }) {
  try {
    const res = await fetchFn(`${base}/audio/speech`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, input: TEXT, voice, response_format: 'mp3' }),
      signal: AbortSignal.timeout(60_000),
    });
    const buf = Buffer.from(await res.arrayBuffer());
    const ct = res.headers.get('content-type') || '';
    return classify(res.status, ct, buf.length, ct.startsWith('audio/') ? '' : buf.toString('utf8'));
  } catch {
    return { verdict: 'unknown', detail: 'the request did not finish' };
  }
}

export async function probe({ key, voiceId, model = 'elevenlabs/eleven-v4', base = 'https://openrouter.ai/api/v1', fetchFn = fetch }) {
  if (!key || !voiceId) return { skipped: true, reason: 'set OPENROUTER_API_KEY and ELEVENLABS_VOICE_ID' };
  const b = base.replace(/\/+$/, '');
  const control = await call({ base: b, key, model, voice: 'sarah', fetchFn });
  const custom = await call({ base: b, key, model, voice: voiceId, fetchFn });
  const conclusion =
    control.verdict !== 'accepted'
      ? 'inconclusive: the control voice failed, so the key or model is the problem'
      : custom.verdict === 'accepted'
        ? 'OpenRouter accepts a custom ElevenLabs voice_id'
        : custom.verdict === 'rejected'
          ? 'OpenRouter refuses the custom voice_id: add the direct ElevenLabs provider'
          : 'inconclusive: the custom call did not give a clear answer';
  return { skipped: false, model, control, custom, conclusion };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const argv = process.argv.slice(2);
  const opt = (n) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : undefined);
  const result = await probe({ key: process.env.OPENROUTER_API_KEY, voiceId: process.env.ELEVENLABS_VOICE_ID, model: opt('--model'), base: process.env.OPENROUTER_BASE_URL });
  if (result.skipped) console.log(`SKIPPED: ${result.reason}`);
  else console.log(JSON.stringify(result, null, 2));
  if (opt('--json')) writeFileSync(opt('--json'), `${JSON.stringify(result, null, 2)}\n`);
}
