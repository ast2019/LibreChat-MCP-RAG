// Uploaded videos live on a volume the api writes and this worker mounts read-only:
// <dir>/<userId>/<assetId>.mp4. A job names them by { userId, assetId }; the path is built here
// from those two validated ids, never taken from the request.
import fs from 'node:fs/promises';
import path from 'node:path';

export const REF_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Whether `ref` has the shape of an upload reference (ids only; nothing touches the disk). */
export const validRef = (ref) =>
  Boolean(ref) && typeof ref === 'object' && typeof ref.userId === 'string' && typeof ref.assetId === 'string' && REF_ID.test(ref.userId) && REF_ID.test(ref.assetId);

/**
 * The real path of a referenced upload, or null when the ids are malformed, the file is missing,
 * is not a regular file, or resolves (through a link) outside `root`.
 */
export async function resolveAssetRef(root, ref) {
  if (!root || !validRef(ref)) {
    return null;
  }
  const base = path.resolve(root);
  const candidate = path.resolve(base, ref.userId, `${ref.assetId}.mp4`);
  if (!candidate.startsWith(base + path.sep)) {
    return null;
  }
  try {
    const [realRoot, real] = await Promise.all([fs.realpath(base), fs.realpath(candidate)]);
    if (!real.startsWith(realRoot + path.sep)) {
      return null;
    }
    const stat = await fs.stat(real);
    return stat.isFile() ? real : null;
  } catch {
    return null;
  }
}
