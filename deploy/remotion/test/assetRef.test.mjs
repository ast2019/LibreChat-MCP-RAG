import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { resolveAssetRef } from '../src/assetRef.mjs';
import { createDiagnostics } from '../src/diagnostics.mjs';
import { createServer } from '../src/server.mjs';

const TOKEN = 't'.repeat(40);
const headers = { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' };
const USER = 'u'.repeat(24);
const ASSET = 'a'.repeat(32);

async function volume() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'clip-assets-'));
  await fs.mkdir(path.join(root, USER));
  await fs.writeFile(path.join(root, USER, `${ASSET}.mp4`), Buffer.from('proxy-bytes'));
  return root;
}

test('an upload reference resolves to its file on the shared volume', async () => {
  const root = await volume();
  const file = await resolveAssetRef(root, { userId: USER, assetId: ASSET });
  assert.equal(file, await fs.realpath(path.join(root, USER, `${ASSET}.mp4`)));
});

test('traversal, odd ids, missing files and links out of the volume are refused', async () => {
  const root = await volume();
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'outside-'));
  await fs.writeFile(path.join(outside, 'secret.mp4'), 'x');
  await fs.symlink(path.join(outside, 'secret.mp4'), path.join(root, USER, `${'b'.repeat(32)}.mp4`));
  const refs = [
    { userId: '..', assetId: ASSET },
    { userId: USER, assetId: '../' + USER + '/' + ASSET },
    { userId: `${USER}/..`, assetId: ASSET },
    { userId: USER, assetId: `${ASSET}.mp4` },
    { userId: USER, assetId: 'c'.repeat(32) },
    { userId: USER, assetId: 'b'.repeat(32) },
    { userId: 7, assetId: ASSET },
    null,
    'x',
  ];
  for (const ref of refs) {
    assert.equal(await resolveAssetRef(root, ref), null, JSON.stringify(ref));
  }
  assert.equal(await resolveAssetRef('', { userId: USER, assetId: ASSET }), null);
});

const fakes = (calls) => ({
  bundleImpl: async () => 'http://bundle',
  selectImpl: async (opts) => ({ id: opts.id, width: 1, height: 1, fps: 30, durationInFrames: 60, props: {} }),
  renderImpl: async (opts) => {
    calls.render = opts;
    await fs.writeFile(opts.outputLocation, Buffer.from('fakemp4'));
  },
});

async function run(assetsDir, assets, fn) {
  const calls = {};
  const server = createServer({
    token: TOKEN,
    diagnostics: createDiagnostics({ print: false }),
    resultTtlMs: 60_000,
    assetsDir,
    ...fakes(calls),
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const res = await fetch(`${base}/jobs`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        storyboard: { title: 'v', scenes: [{ type: 'image', durationSec: 2, image: 'vid' }] },
        assets,
      }),
    });
    await fn({ res, base, calls, server });
  } finally {
    server.close();
  }
}

test('a job with an assetRef reads the video from the volume, with no base64', async () => {
  const root = await volume();
  await run(root, { vid: { kind: 'video', mime: 'video/mp4', ref: { userId: USER, assetId: ASSET } } }, async ({ res, base, calls }) => {
    assert.equal(res.status, 202);
    const { jobId } = await res.json();
    for (let i = 0; i < 200 && !calls.render; i += 1) {
      await new Promise((r) => setTimeout(r, 10));
    }
    const ref = calls.render.inputProps.assets.vid;
    assert.match(ref.src, /^http:\/\/127\.0\.0\.1:\d+\/media\/[0-9a-f-]{36}\/vid\.mp4$/);
    assert.ok(jobId);
    assert.deepEqual(await fs.readdir(path.join(root, USER)), [`${ASSET}.mp4`], 'the volume is untouched');
  });
});

test('an assetRef that escapes the volume or does not exist is a 400, never a read', async () => {
  const root = await volume();
  for (const ref of [
    { userId: USER, assetId: 'd'.repeat(32) },
    { userId: '..', assetId: ASSET },
    { userId: USER, assetId: '../x' },
  ]) {
    await run(root, { vid: { kind: 'video', mime: 'video/mp4', ref } }, async ({ res }) => {
      assert.equal(res.status, 400, JSON.stringify(ref));
    });
  }
  await run(root, { vid: { kind: 'image', mime: 'image/png', ref: { userId: USER, assetId: ASSET } } }, async ({ res }) => {
    assert.equal(res.status, 400, 'a ref is only for video');
  });
  await run(
    root,
    { vid: { kind: 'video', mime: 'video/mp4', base64: 'x'.repeat(40), ref: { userId: USER, assetId: ASSET } } },
    async ({ res }) => {
      assert.equal(res.status, 400, 'not both a ref and bytes');
    },
  );
});

test('the base64 video path still works as before', async () => {
  const root = await volume();
  await run(root, { vid: { kind: 'video', mime: 'video/mp4', base64: Buffer.from('mp4bytes-0123456789').toString('base64') } }, async ({ res }) => {
    assert.equal(res.status, 202);
  });
});
