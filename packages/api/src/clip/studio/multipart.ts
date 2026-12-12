import Busboy from 'busboy';
import type { IncomingMessage } from 'node:http';

/** Room for the multipart boundary and the small fields around the file */
const OVERHEAD_BYTES = 64 * 1024;

export type ReceivedUpload =
  | { ok: true; fields: Record<string, string>; file: Buffer }
  | { ok: false; code: 'upload_too_large' | 'invalid_request' };

/**
 * Reads one multipart upload: the recording as the `file` part and a few short text fields. The
 * parser stops at `maxBytes` of file, so memory is bounded by the configured limit, and the
 * file's own name is never read.
 */
export function receiveUpload(req: IncomingMessage, maxBytes: number): Promise<ReceivedUpload> {
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > maxBytes + OVERHEAD_BYTES) {
    return Promise.resolve({ ok: false, code: 'upload_too_large' });
  }
  return new Promise((resolve) => {
    let busboy: ReturnType<typeof Busboy>;
    try {
      busboy = Busboy({
        headers: req.headers,
        limits: { files: 1, fields: 8, parts: 10, fileSize: maxBytes, fieldSize: 256 },
      });
    } catch {
      resolve({ ok: false, code: 'invalid_request' });
      return;
    }
    const fields: Record<string, string> = {};
    const chunks: Buffer[] = [];
    let file: Buffer | undefined;
    let tooLarge = false;
    let settled = false;
    const done = (value: ReceivedUpload): void => {
      if (settled) {
        return;
      }
      settled = true;
      req.unpipe(busboy);
      req.resume();
      resolve(value);
    };
    busboy.on('field', (name, value) => {
      fields[name] = value;
    });
    busboy.on('file', (name, stream) => {
      if (name !== 'file' || file || chunks.length) {
        stream.resume();
        return;
      }
      stream.on('data', (chunk: Buffer) => chunks.push(chunk));
      stream.on('limit', () => {
        tooLarge = true;
        chunks.length = 0;
        done({ ok: false, code: 'upload_too_large' });
      });
      stream.on('end', () => {
        if (!tooLarge) {
          file = Buffer.concat(chunks);
        }
      });
    });
    busboy.on('filesLimit', () => done({ ok: false, code: 'invalid_request' }));
    busboy.on('error', () => done({ ok: false, code: 'invalid_request' }));
    busboy.on('close', () =>
      done(file ? { ok: true, fields, file } : { ok: false, code: 'invalid_request' }),
    );
    req.on('close', () => {
      if (!req.complete) {
        done({ ok: false, code: 'invalid_request' });
      }
    });
    req.pipe(busboy);
  });
}
