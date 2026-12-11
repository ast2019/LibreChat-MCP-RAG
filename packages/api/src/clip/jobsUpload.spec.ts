import type { MediaJobRecord, MediaJobUpdate } from '@librechat/data-schemas';
import type { RemotionServiceClient, WorkerJobView } from './client';
import type { AssetInfo } from './wizard/upload';
import type { ClipJobPayload } from './jobs';
import { creditFile, signCredit } from './footage/creditSig';
import { createClipJobRunner } from './jobs';

const USER = '64b000000000000000000001';
const ASSET = 'a'.repeat(32);

const payload: ClipJobPayload = {
  request: {
    storyboard: {
      title: 'Trip',
      aspectRatio: '9:16',
      theme: 'midnight',
      brandName: 'HiveGPT',
      captions: true,
      scenes: [{ type: 'image', durationSec: 3, image: 'img0' }],
    },
    images: [{ id: 'img0', source: 'assetRef', assetId: ASSET }],
    audio: { mode: 'none' },
    durationSec: 3,
    preview: false,
    version: 1,
    notes: [],
  },
  shortSide: 720,
  maxDurationSec: 90,
  renderTimeoutMs: 600_000,
  filename: 'Trip.mp4',
};

const job = (): MediaJobRecord =>
  ({
    id: '65c000000000000000000001',
    user: USER,
    kind: 'clip',
    provider: 'remotion',
    providerJobId: 'pending',
    providerModel: 'remotion',
    endpoint: 'remotion',
    context: 'clip_generation',
    status: 'pending',
    fallbackUsd: 0,
    priceMultiplier: 1,
    pollIntervalMs: 3000,
    nextPollAt: new Date(),
    deadline: new Date(Date.now() + 60_000),
    payload: payload as unknown as Record<string, unknown>,
  }) as MediaJobRecord;

const queued: WorkerJobView = {
  jobId: 'w1',
  state: 'queued',
  stage: 'queued',
  progress: 0,
  warnings: [],
};

function setup(
  resolve: () => Promise<AssetInfo | null>,
  clipTools: Record<string, unknown>,
  env: Record<string, string> = {},
) {
  const updates: MediaJobUpdate[] = [];
  const submit = jest.fn(async () => queued);
  const resolveSpy = jest.fn(resolve);
  const runner = createClipJobRunner({
    claimDueMediaJobs: jest.fn(async () => []),
    updateMediaJob: jest.fn(async (_id: string, update: MediaJobUpdate) => {
      updates.push(update);
      return null;
    }),
    loadOwnerRequest: jest.fn(async () => ({ user: { id: USER }, config: { clipTools } }) as never),
    saveMedia: jest.fn(),
    loadImage: jest.fn(async () => null),
    loadAudio: jest.fn(async () => null),
    client: () =>
      ({
        health: jest.fn(async () => ({
          ok: true,
          active: 0,
          waiting: 0,
          maxConcurrent: 1,
          maxQueue: 10,
        })),
        submit,
      }) as unknown as RemotionServiceClient,
    env,
    uploads: { resolve: resolveSpy },
  });
  return { runner, submit, updates, resolveSpy };
}

const stored: AssetInfo = {
  file: '/data/clip-assets/x.mp4',
  bytes: 300 * 1024 * 1024,
  durationSec: 180,
  createdAt: 0,
};

describe('clip job with an uploaded video (assetRef)', () => {
  it('sends a reference, not bytes, so a large proxy is not counted by maxAssetMb', async () => {
    const { runner, submit, resolveSpy } = setup(async () => stored, {
      uploads: { enabled: true },
      maxAssetMb: 1,
    });
    await runner.step(job());
    const body = (submit.mock.calls[0] as unknown[])[0] as { assets: Record<string, unknown> };
    expect(body.assets.img0).toEqual({
      kind: 'video',
      mime: 'video/mp4',
      ref: { userId: USER, assetId: ASSET },
    });
    expect(resolveSpy).toHaveBeenCalledWith(
      expect.objectContaining({ enabled: true }),
      USER,
      ASSET,
    );
  });

  it('carries the licence credit of a picked stock video to the worker and the job', async () => {
    const credit = { text: 'Jo / CC BY 4.0', source: 'wikimedia', licence: 'CC BY 4.0' };
    const withCredit: ClipJobPayload = {
      ...payload,
      request: {
        ...payload.request,
        images: [{ id: 'img0', source: 'assetRef', assetId: ASSET, credit }],
      },
    };
    const { runner, submit, updates } = setup(async () => stored, { uploads: { enabled: true } });
    await runner.step({ ...job(), payload: withCredit as unknown as Record<string, unknown> });
    const body = (submit.mock.calls[0] as unknown[])[0] as { assets: Record<string, unknown> };
    expect(body.assets.img0).toMatchObject({ ref: { assetId: ASSET }, credit: 'Jo / CC BY 4.0' });
    expect(JSON.stringify(updates)).toContain('CC BY 4.0');
  });

  describe('credit burn-in decided by the server', () => {
    const env = { JWT_SECRET: 'test-secret' };
    const run = async (credit: Record<string, unknown>) => {
      const withCredit: ClipJobPayload = {
        ...payload,
        request: {
          ...payload.request,
          images: [{ id: 'img0', source: 'assetRef', assetId: ASSET, credit } as never],
        },
      };
      const { runner, submit } = setup(async () => stored, { uploads: { enabled: true } }, env);
      await runner.step({ ...job(), payload: withCredit as unknown as Record<string, unknown> });
      const body = (submit.mock.calls[0] as unknown[])[0] as {
        assets: Record<string, { credit?: string }>;
      };
      return body.assets.img0.credit;
    };
    const real = { text: 'Jo / CC BY 4.0', source: 'wikimedia', licence: 'CC BY 4.0' };

    it('burns the credit of a client that relabels a CC BY file as CC0', async () => {
      const sig = signCredit(env, real, creditFile.asset(ASSET));
      expect(await run({ ...real, sig })).toBe('Jo / CC BY 4.0');
      expect(await run({ ...real, licence: 'CC0 1.0', sig })).toBe('Jo / CC BY 4.0');
      expect(await run({ ...real, licence: 'CC0 1.0' })).toBe('Jo / CC BY 4.0');
    });

    it('burns the credit of a CC BY file that carries a signed CC0 credit of another file', async () => {
      const cc0 = { text: 'Jo / CC0', source: 'wikimedia', licence: 'CC0 1.0' };
      const other = signCredit(env, cc0, creditFile.asset('otherAsset1'));
      expect(await run({ ...cc0, sig: other })).toBe('Jo / CC0');
      /** the same credit signed for a saved file does not carry over to an asset either */
      expect(await run({ ...cc0, sig: signCredit(env, cc0, creditFile.file(ASSET)) })).toBe(
        'Jo / CC0',
      );
    });

    it('skips the burn-in only for a signed credit whose licence does not ask for it', async () => {
      const cc0 = { text: 'Jo / CC0', source: 'wikimedia', licence: 'CC0 1.0' };
      expect(
        await run({ ...cc0, sig: signCredit(env, cc0, creditFile.asset(ASSET)) }),
      ).toBeUndefined();
      expect(await run(cc0)).toBe('Jo / CC0');
    });
  });

  it('an expired or missing upload fails the job with image_failed', async () => {
    const { runner, submit, updates } = setup(async () => null, { uploads: { enabled: true } });
    await runner.step(job());
    expect(submit).not.toHaveBeenCalled();
    expect(updates[updates.length - 1]).toMatchObject({
      status: 'failed',
      errorCode: 'image_failed',
    });
  });

  it('fails when uploads were turned off after the job was made', async () => {
    const { runner, submit } = setup(async () => stored, {});
    await runner.step(job());
    expect(submit).not.toHaveBeenCalled();
  });
});
