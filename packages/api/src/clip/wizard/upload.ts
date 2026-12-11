import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { TClipToolsConfig } from 'librechat-data-provider';
import type { Readable } from 'node:stream';

export type UploadSettings = TClipToolsConfig['uploads'];

export interface VideoProbe {
  durationSec: number;
  codec: string;
  width: number;
  height: number;
}

/** ffprobe and ffmpeg behind an interface; the real ones are in `uploadRunners.ts`. */
export interface UploadRunners {
  /** Null when the file has no usable picture track */
  probe: (file: string, timeoutSec: number) => Promise<VideoProbe | null>;
  convert: (input: string, output: string, maxSeconds: number, timeoutSec: number) => Promise<void>;
}

export interface UploadServiceDeps {
  runners: UploadRunners;
  /** Milliseconds since the epoch; the real clock when absent */
  now?: () => number;
  /** A random 32-character hex id; `crypto.randomBytes` when absent */
  randomId?: () => string;
  /** Whether a project still exists; assets held by an existing project outlive the TTL */
  projectExists?: (userId: string, projectId: string) => Promise<boolean>;
  /** Whether a queued or running job still uses the asset; such a file is not removed at its TTL */
  assetInUse?: (userId: string, assetId: string) => Promise<boolean>;
}

export type UploadFailureCode =
  | 'invalid_video'
  | 'upload_too_large'
  | 'upload_too_long'
  | 'upload_quota';

export type UploadResult =
  | {
      ok: true;
      assetId: string;
      durationSec: number;
      bytes: number;
      width: number;
      height: number;
      expiresAt: number;
    }
  | { ok: false; code: UploadFailureCode; message: string };

export interface AssetInfo {
  file: string;
  bytes: number;
  durationSec: number;
  createdAt: number;
}

export interface UploadService {
  /** Streams a video to disk, checks it, converts it to a proxy and stores it for `userId` */
  ingest: (
    settings: UploadSettings,
    userId: string,
    source: Readable,
    options?: { projectId?: string },
  ) => Promise<UploadResult>;
  /** The stored file when it exists, belongs to `userId` and has not expired */
  resolve: (settings: UploadSettings, userId: string, assetId: string) => Promise<AssetInfo | null>;
  /** Removes expired files and leftovers of interrupted uploads */
  cleanup: (settings: UploadSettings) => Promise<{ removed: number }>;
  /** Removes the files an upload attached to a project */
  removeProject: (
    settings: UploadSettings,
    userId: string,
    projectId: string,
  ) => Promise<{ removed: number }>;
}

/** Ids used in paths: the user id and the random asset id, never a file name. */
export const ASSET_PATH_ID: RegExp = /^[A-Za-z0-9_-]{1,64}$/;
const HOUR_MS = 3_600_000;
const TMP = '.tmp';
/** Seconds of tolerance for container rounding (a 3 minute file reads 180.02) */
const LENGTH_SLACK_SEC = 0.5;
const IMAGE_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'avif', 'avis', 'mif1', 'msf1']);

/** The container kind from the first bytes; names and headers are never read. */
export function sniffVideo(head: Buffer): 'mp4' | 'webm' | 'avi' | null {
  if (head.length >= 12 && head.toString('latin1', 4, 8) === 'ftyp') {
    return IMAGE_BRANDS.has(head.toString('latin1', 8, 12).trim()) ? null : 'mp4';
  }
  if (
    head.length >= 4 &&
    head[0] === 0x1a &&
    head[1] === 0x45 &&
    head[2] === 0xdf &&
    head[3] === 0xa3
  ) {
    return 'webm';
  }
  if (
    head.length >= 12 &&
    head.toString('latin1', 0, 4) === 'RIFF' &&
    head.toString('latin1', 8, 12) === 'AVI '
  ) {
    return 'avi';
  }
  return null;
}

const mb = (bytes: number): number => Math.round((bytes / 1024 / 1024) * 10) / 10;

const refuse = (code: UploadFailureCode, message: string): UploadResult => ({
  ok: false,
  code,
  message,
});

class Refusal extends Error {
  constructor(readonly result: UploadResult) {
    super('upload refused');
  }
}

interface Sidecar {
  createdAt: number;
  bytes: number;
  durationSec: number;
  projectId?: string;
}

/** Counts bytes, checks the type on the first bytes and stops the stream past the limit. */
function guard(maxBytes: number): Transform {
  let total = 0;
  let head: Buffer = Buffer.alloc(0);
  let checked = false;
  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      total += chunk.length;
      if (total > maxBytes) {
        callback(
          new Refusal(
            refuse(
              'upload_too_large',
              `The video is larger than the ${mb(maxBytes)} MB upload limit.`,
            ),
          ),
        );
        return;
      }
      if (!checked) {
        head = Buffer.concat([head, chunk]).subarray(0, 32);
        if (head.length >= 12) {
          checked = true;
          if (!sniffVideo(head)) {
            callback(new Refusal(refuse('invalid_video', 'The file is not a supported video.')));
            return;
          }
        }
      }
      callback(null, chunk);
    },
    flush(callback) {
      if (!checked) {
        callback(new Refusal(refuse('invalid_video', 'The file is not a supported video.')));
        return;
      }
      callback();
    },
  });
}

const exists = async (file: string): Promise<boolean> =>
  fs.promises.access(file).then(
    () => true,
    () => false,
  );

const remove = (file: string): Promise<void> => fs.promises.rm(file, { force: true });

/**
 * Stores user videos as converted proxies under `<dir>/<userId>/<assetId>.mp4` with a small JSON
 * sidecar. The upload's own file name is never seen here, so it cannot reach the disk.
 */
export function createUploadService(deps: UploadServiceDeps): UploadService {
  const now = deps.now ?? Date.now;
  const randomId = deps.randomId ?? (() => crypto.randomBytes(16).toString('hex'));
  /** Uploads in progress per user, counted against the per-user limit */
  const inflight = new Map<string, number>();
  const waiting: Array<() => void> = [];
  let converting = 0;

  const acquire = async (limit: number): Promise<void> => {
    if (converting < limit) {
      converting += 1;
      return;
    }
    await new Promise<void>((resolve) => waiting.push(resolve));
  };
  const release = (): void => {
    const next = waiting.shift();
    if (next) {
      /** The slot passes straight to the next waiter */
      next();
      return;
    }
    converting -= 1;
  };

  const userDir = (settings: UploadSettings, userId: string): string =>
    path.join(settings.dir, userId);

  const readSidecar = async (file: string): Promise<Sidecar | null> => {
    try {
      const data = JSON.parse(await fs.promises.readFile(file, 'utf8')) as Partial<Sidecar>;
      return typeof data.createdAt === 'number' && typeof data.bytes === 'number'
        ? {
            createdAt: data.createdAt,
            bytes: data.bytes,
            durationSec: Number(data.durationSec) || 0,
            ...(typeof data.projectId === 'string' ? { projectId: data.projectId } : {}),
          }
        : null;
    } catch {
      return null;
    }
  };

  const listUser = async (
    settings: UploadSettings,
    userId: string,
  ): Promise<Array<{ assetId: string; sidecar: Sidecar | null }>> => {
    const dir = userDir(settings, userId);
    const names = await fs.promises.readdir(dir).catch(() => [] as string[]);
    const ids = names.filter((name) => name.endsWith('.mp4')).map((name) => name.slice(0, -4));
    return Promise.all(
      ids.map(async (assetId) => ({
        assetId,
        sidecar: await readSidecar(path.join(dir, `${assetId}.json`)),
      })),
    );
  };

  /**
   * Whether an existing project of the user, or a job that has not finished, still holds the
   * asset (it then outlives the TTL).
   */
  const held = async (userId: string, assetId: string, sidecar: Sidecar): Promise<boolean> => {
    /** A failed lookup keeps the file; nothing is deleted on a transient error */
    if (
      sidecar.projectId &&
      deps.projectExists &&
      (await deps.projectExists(userId, sidecar.projectId).catch(() => true))
    ) {
      return true;
    }
    return !!deps.assetInUse && (await deps.assetInUse(userId, assetId).catch(() => true));
  };

  const removeAsset = async (settings: UploadSettings, userId: string, assetId: string) => {
    const dir = userDir(settings, userId);
    await Promise.all([
      remove(path.join(dir, `${assetId}.mp4`)),
      remove(path.join(dir, `${assetId}.json`)),
    ]);
  };

  const ingest: UploadService['ingest'] = async (settings, userId, source, options) => {
    if (!ASSET_PATH_ID.test(userId)) {
      source.destroy();
      return refuse('invalid_video', 'The upload is not allowed.');
    }
    /** A project id counts only when it is an existing project of this user */
    const projectId =
      options?.projectId &&
      deps.projectExists &&
      (await deps.projectExists(userId, options.projectId).catch(() => false))
        ? options.projectId
        : undefined;
    const maxBytes = settings.maxUploadMb * 1024 * 1024;
    const quotaBytes = settings.userQuotaMb * 1024 * 1024;
    const listed = await listUser(settings, userId);
    /** Files past the TTL that no project holds are unusable; they are removed, not counted */
    const existing: typeof listed = [];
    for (const item of listed) {
      if (
        item.sidecar &&
        now() - item.sidecar.createdAt > settings.ttlHours * HOUR_MS &&
        !(await held(userId, item.assetId, item.sidecar))
      ) {
        await removeAsset(settings, userId, item.assetId);
      } else {
        existing.push(item);
      }
    }
    const running = inflight.get(userId) ?? 0;
    const used = existing.reduce((sum, item) => sum + (item.sidecar?.bytes ?? 0), 0);
    if (existing.length + running >= settings.maxUploadsPerUser || used >= quotaBytes) {
      source.destroy();
      return refuse(
        'upload_quota',
        existing.length + running >= settings.maxUploadsPerUser
          ? `You already have ${settings.maxUploadsPerUser} uploaded videos. Delete one first.`
          : `Your upload space (${settings.userQuotaMb} MB) is full.`,
      );
    }
    inflight.set(userId, running + 1);
    const tmpDir = path.join(settings.dir, TMP);
    const base = randomId();
    const original = path.join(tmpDir, `${base}.upload`);
    const proxy = path.join(tmpDir, `${base}.mp4`);
    let slot = false;
    try {
      await fs.promises.mkdir(tmpDir, { recursive: true, mode: 0o700 });
      try {
        await pipeline(
          source,
          guard(maxBytes),
          fs.createWriteStream(original, { flags: 'wx', mode: 0o600 }),
        );
      } catch (error) {
        if (error instanceof Refusal) {
          source.destroy();
          return error.result;
        }
        throw error;
      }
      /** Probes and the conversion share the slots: ffprobe is a child process like ffmpeg */
      await acquire(settings.maxConversions);
      slot = true;
      const info = await deps.runners.probe(original, settings.timeoutSec).catch(() => null);
      if (!info) {
        return refuse('invalid_video', 'The file is not a video that can be read.');
      }
      if (info.durationSec > settings.maxSeconds + LENGTH_SLACK_SEC) {
        return refuse(
          'upload_too_long',
          `The video is ${Math.ceil(info.durationSec)} seconds long; the limit is ${settings.maxSeconds} seconds.`,
        );
      }
      try {
        await deps.runners.convert(original, proxy, settings.maxSeconds, settings.timeoutSec);
      } catch {
        return refuse('invalid_video', 'The video could not be converted.');
      }
      /** The original is not kept once the proxy exists */
      await remove(original);
      const size = (await fs.promises.stat(proxy)).size;
      if (used + size > quotaBytes) {
        return refuse('upload_quota', `Your upload space (${settings.userQuotaMb} MB) is full.`);
      }
      const assetId = randomId();
      const dir = userDir(settings, userId);
      await fs.promises.mkdir(dir, { recursive: true, mode: 0o755 });
      const createdAt = now();
      const sidecar: Sidecar = {
        createdAt,
        bytes: size,
        durationSec: info.durationSec,
        ...(projectId ? { projectId } : {}),
      };
      await fs.promises.writeFile(path.join(dir, `${assetId}.json`), JSON.stringify(sidecar), {
        mode: 0o644,
      });
      await fs.promises.rename(proxy, path.join(dir, `${assetId}.mp4`));
      await fs.promises.chmod(path.join(dir, `${assetId}.mp4`), 0o644);
      const proxied = await deps.runners
        .probe(path.join(dir, `${assetId}.mp4`), settings.timeoutSec)
        .catch(() => null);
      return {
        ok: true,
        assetId,
        durationSec: Math.round((proxied?.durationSec ?? info.durationSec) * 10) / 10,
        bytes: size,
        width: proxied?.width ?? info.width,
        height: proxied?.height ?? info.height,
        expiresAt: createdAt + settings.ttlHours * HOUR_MS,
      };
    } finally {
      if (slot) {
        release();
      }
      const left = (inflight.get(userId) ?? 1) - 1;
      /** An entry is kept only while the user has an upload in progress */
      if (left > 0) {
        inflight.set(userId, left);
      } else {
        inflight.delete(userId);
      }
      await Promise.all([remove(original), remove(proxy)]);
    }
  };

  const resolve: UploadService['resolve'] = async (settings, userId, assetId) => {
    if (!ASSET_PATH_ID.test(userId) || !ASSET_PATH_ID.test(assetId)) {
      return null;
    }
    const dir = userDir(settings, userId);
    const file = path.join(dir, `${assetId}.mp4`);
    const sidecar = await readSidecar(path.join(dir, `${assetId}.json`));
    if (!sidecar || !(await exists(file))) {
      return null;
    }
    if (
      now() - sidecar.createdAt > settings.ttlHours * HOUR_MS &&
      !(await held(userId, assetId, sidecar))
    ) {
      return null;
    }
    return {
      file,
      bytes: sidecar.bytes,
      durationSec: sidecar.durationSec,
      createdAt: sidecar.createdAt,
    };
  };

  const cleanup: UploadService['cleanup'] = async (settings) => {
    let removed = 0;
    const ttl = settings.ttlHours * HOUR_MS;
    const users = await fs.promises
      .readdir(settings.dir, { withFileTypes: true })
      .catch(() => [] as fs.Dirent[]);
    for (const entry of users) {
      if (!entry.isDirectory()) {
        continue;
      }
      if (entry.name === TMP) {
        const dir = path.join(settings.dir, TMP);
        for (const name of await fs.promises.readdir(dir).catch(() => [] as string[])) {
          const stat = await fs.promises.stat(path.join(dir, name)).catch(() => null);
          if (stat && now() - stat.mtimeMs > HOUR_MS) {
            await remove(path.join(dir, name));
          }
        }
        continue;
      }
      if (!ASSET_PATH_ID.test(entry.name)) {
        continue;
      }
      const userId = entry.name;
      for (const { assetId, sidecar } of await listUser(settings, userId)) {
        let drop = false;
        if (!sidecar) {
          /** Without its sidecar a file is a leftover of an interrupted upload */
          const stat = await fs.promises
            .stat(path.join(userDir(settings, userId), `${assetId}.mp4`))
            .catch(() => null);
          drop = !!stat && now() - stat.mtimeMs > HOUR_MS;
        } else if (now() - sidecar.createdAt > ttl) {
          drop = !(await held(userId, assetId, sidecar));
        }
        if (drop) {
          await removeAsset(settings, userId, assetId);
          removed += 1;
        }
      }
      const left = await fs.promises.readdir(userDir(settings, userId)).catch(() => ['x']);
      if (left.length === 0) {
        await fs.promises.rmdir(userDir(settings, userId)).catch(() => undefined);
      }
    }
    return { removed };
  };

  const removeProject: UploadService['removeProject'] = async (settings, userId, projectId) => {
    if (!ASSET_PATH_ID.test(userId)) {
      return { removed: 0 };
    }
    let removed = 0;
    for (const { assetId, sidecar } of await listUser(settings, userId)) {
      if (sidecar?.projectId === projectId) {
        await removeAsset(settings, userId, assetId);
        removed += 1;
      }
    }
    return { removed };
  };

  return { ingest, resolve, cleanup, removeProject };
}
