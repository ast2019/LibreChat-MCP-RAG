import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classify, probe } from './probe-elevenlabs-voice.mjs';

const audio = (n = 5000) => new Response(Buffer.alloc(n), { status: 200, headers: { 'Content-Type': 'audio/mpeg' } });
const refused = () => new Response(JSON.stringify({ error: { code: 400, message: 'Unknown voice' } }), { status: 400, headers: { 'Content-Type': 'application/json' } });

test('without keys the probe skips and never calls the network', async () => {
  const fetchFn = () => assert.fail('no request expected');
  assert.deepEqual(await probe({ key: '', voiceId: 'x', fetchFn }), { skipped: true, reason: 'set OPENROUTER_API_KEY and ELEVENLABS_VOICE_ID' });
  assert.equal((await probe({ key: 'k', voiceId: '', fetchFn })).skipped, true);
});

test('both calls accepted means custom voice ids work', async () => {
  const r = await probe({ key: 'k', voiceId: 'abc', fetchFn: async () => audio() });
  assert.equal(r.custom.verdict, 'accepted');
  assert.match(r.conclusion, /accepts/);
});

test('control accepted and custom refused means the direct provider is needed', async () => {
  let n = 0;
  const r = await probe({ key: 'k', voiceId: 'abc', fetchFn: async () => (n++ === 0 ? audio() : refused()) });
  assert.equal(r.custom.verdict, 'rejected');
  assert.equal(r.custom.detail, '400: Unknown voice');
  assert.match(r.conclusion, /direct ElevenLabs/);
});

test('a failing control is inconclusive, and the key is never in the result', async () => {
  const r = await probe({ key: 'sk-secret', voiceId: 'abc', fetchFn: async () => refused() });
  assert.match(r.conclusion, /inconclusive/);
  assert.doesNotMatch(JSON.stringify(r), /sk-secret/);
  assert.equal((await probe({ key: 'k', voiceId: 'a', fetchFn: async () => { throw new Error('boom sk-secret'); } })).control.verdict, 'unknown');
});

test('classify treats short audio and 5xx as not accepted', () => {
  assert.equal(classify(200, 'audio/mpeg', 10, '').verdict, 'unknown');
  assert.equal(classify(502, 'application/json', 0, '{}').verdict, 'unknown');
});
