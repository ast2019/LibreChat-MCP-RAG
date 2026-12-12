import Busboy from 'busboy';
import { logger } from '@librechat/data-schemas';
import type { TClipWizardUploadResponse } from 'librechat-data-provider';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Readable } from 'node:stream';
import type { ClipWizardDeps, WizardReply, WizardErrorBody } from './types';
import type { UploadResult, UploadService, UploadSettings } from './upload';
import type { ServerRequest } from '~/types';
import { getSafeErrorMetadata } from '~/utils/errors';
import { openWizard } from './access';
import { fail } from './types';

/** Room for the multipart boundary and the small fields around the file */
const OVERHEAD_BYTES = 64 * 1024;
/** After a refusal, at most this much of the rest of the body is read before reading pauses */
const DRAIN_CAP_BYTES = 1024 * 1024;
/** After the reply is sent, how long the client may keep sending before the socket is cut */
const CLOSE_GRACE_MS = 2000;
const PROJECT_ID = /^[A-Za-z0-9_-]{1,40}$/;

export type UploadFailureBody = WizardErrorBody & {
  error: WizardErrorBody['error'] & { message?: string };
};
export type UploadReply = WizardReply<TClipWizardUploadResponse | UploadFailureBody>;

/** The failure as a reply: a stable code for the UI and a plain message with the numbers. */
export function failedUpload(
  result: Extract<UploadResult, { ok: false }>,
): WizardReply<UploadFailureBody> {
  const reply = fail(result.code);
  return {
    status: reply.status,
    body: { error: { code: result.code, message: result.message } },
  };
}

type Parsed =
  | { ok: true; result: UploadResult }
  | { ok: false; reply: WizardReply<WizardErrorBody> };

/**
 * Reads the first file of a multipart request as a stream into `ingest`; nothing is buffered.
 * Fields before the file (`projectId`) are read; the file's own name is dropped unread.
 */
function receive(
  req: ServerRequest,
  settings: UploadSettings,
  ingest: (source: Readable, projectId?: string) => Promise<UploadResult>,
): Promise<Parsed> {
  const limit = settings.maxUploadMb * 1024 * 1024;
  return new Promise((resolve) => {
    let busboy: ReturnType<typeof Busboy>;
    try {
      busboy = Busboy({
        headers: req.headers,
        limits: { files: 1, fields: 4, parts: 6, fileSize: limit + 1, fieldSize: 256 },
      });
    } catch {
      resolve({ ok: false, reply: fail('invalid_request') });
      return;
    }
    let projectId: string | undefined;
    let started = false;
    let pending: Promise<UploadResult> | undefined;
    let current: Readable | undefined;
    const finish = (value: Parsed): void => {
      req.unpipe(busboy);
      /** What is left of the body is read and dropped, never kept, and only up to a cap */
      let drained = 0;
      req.on('data', (chunk: Buffer) => {
        drained += chunk.length;
        if (drained > DRAIN_CAP_BYTES) {
          /** Stops reading without closing, so the reply below can still reach the client */
          req.pause();
        }
      });
      req.resume();
      resolve(value);
    };
    busboy.on('field', (name, value) => {
      if (name === 'projectId' && PROJECT_ID.test(value)) {
        projectId = value;
      }
    });
    busboy.on('file', (name, file) => {
      if (name !== 'file' || started) {
        file.resume();
        return;
      }
      started = true;
      current = file;
      pending = ingest(file, projectId);
      pending.then(
        (result) => finish({ ok: true, result }),
        (error: unknown) => {
          if (req.destroyed && !req.complete) {
            /** The client went away mid-upload; that is not a server fault */
            finish({ ok: false, reply: fail('invalid_request') });
            return;
          }
          logger.error('[clip] video upload failed', getSafeErrorMetadata(error));
          finish({ ok: false, reply: fail('server_error') });
        },
      );
    });
    busboy.on('filesLimit', () => finish({ ok: false, reply: fail('invalid_request') }));
    busboy.on('error', () => finish({ ok: false, reply: fail('invalid_request') }));
    busboy.on('close', () => {
      if (!started) {
        resolve({ ok: false, reply: fail('invalid_request') });
      }
    });
    /** A client that leaves mid-upload would otherwise leave the file stream open for good */
    req.on('close', () => {
      if (!req.complete) {
        current?.destroy(new Error('client aborted the upload'));
        if (!started) {
          resolve({ ok: false, reply: fail('invalid_request') });
        }
      }
    });
    req.pipe(busboy);
  });
}

/**
 * Sends a wizard reply. A reply that left the request body unread goes out with
 * `Connection: close`, and the socket is cut only after the reply is flushed, so the client
 * sees the status and error code instead of a reset.
 */
export function sendWizardReply(
  req: IncomingMessage,
  res: ServerResponse,
  reply: WizardReply,
): void {
  const send = (): void => {
    res.writeHead(reply.status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(reply.body));
  };
  if (!reply.closeConnection || req.complete) {
    send();
    return;
  }
  res.setHeader('Connection', 'close');
  res.once('finish', () => {
    /** Reading resumes (and is dropped) so closing does not reset the connection mid-reply */
    req.resume();
    setTimeout(() => req.destroy(), CLOSE_GRACE_MS).unref();
  });
  send();
}

/** POST upload: a user's own video, streamed to disk, checked, converted and stored. */
export async function uploadWizardVideo(
  req: ServerRequest,
  deps: ClipWizardDeps & { uploads: UploadService },
): Promise<UploadReply> {
  const gate = await openWizard(req, deps);
  if (!gate.ok) {
    return gate.reply;
  }
  const settings = gate.config.uploads;
  if (!settings.enabled) {
    return fail('unavailable');
  }
  const userId = (req.user as { id?: string } | undefined)?.id;
  if (!userId) {
    return fail('not_allowed');
  }
  const declared = Number(req.headers['content-length']);
  if (Number.isFinite(declared) && declared > settings.maxUploadMb * 1024 * 1024 + OVERHEAD_BYTES) {
    req.resume();
    return {
      ...failedUpload({
        ok: false,
        code: 'upload_too_large',
        message: `The video is larger than the ${settings.maxUploadMb} MB upload limit.`,
      }),
      closeConnection: true,
    };
  }
  const parsed = await receive(req, settings, (source, projectId) =>
    deps.uploads.ingest(settings, userId, source, projectId ? { projectId } : undefined),
  );
  /** A refusal can come before the body is read to its end; the connection is then closed after it */
  const unread = !req.complete;
  if (!parsed.ok) {
    return { ...parsed.reply, ...(unread ? { closeConnection: true } : {}) };
  }
  if (!parsed.result.ok) {
    return { ...failedUpload(parsed.result), ...(unread ? { closeConnection: true } : {}) };
  }
  const { assetId, durationSec, bytes, width, height, expiresAt } = parsed.result;
  return { status: 200, body: { assetId, durationSec, bytes, width, height, expiresAt } };
}
