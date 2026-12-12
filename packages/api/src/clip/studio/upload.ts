import { createHash } from 'node:crypto';
import type { TClipStudioVoicesConfig } from 'librechat-data-provider';
import { audioSeconds, sniffAudio } from '../audioProbe';

export type RecordingFailure =
  | 'upload_too_large'
  | 'invalid_audio'
  | 'audio_too_short'
  | 'audio_too_long';

export type RecordingInfo = {
  mime: string;
  ext: string;
  durationSec: number;
  bytes: number;
  sha256: string;
  sampleRate?: number;
};

/** PCM WAV sample rate, read from the fmt chunk header; undefined for other formats. */
function wavRate(buffer: Buffer): number | undefined {
  if (buffer.length < 28 || buffer.toString('ascii', 0, 4) !== 'RIFF') {
    return undefined;
  }
  const rate = buffer.readUInt32LE(24);
  return rate > 0 && rate < 1_000_000 ? rate : undefined;
}

/**
 * Checks an uploaded recording by its bytes: size, real type, real length. The file name, the
 * claimed mime and any client-sent length are never read.
 */
export function inspectRecording(
  buffer: Buffer,
  limits: Pick<TClipStudioVoicesConfig, 'maxUploadMb' | 'minSeconds' | 'maxSeconds'>,
): { ok: true; info: RecordingInfo } | { ok: false; error: { code: RecordingFailure } } {
  if (buffer.length > limits.maxUploadMb * 1024 * 1024) {
    return { ok: false, error: { code: 'upload_too_large' } };
  }
  const kind = sniffAudio(buffer);
  const seconds = kind ? audioSeconds(buffer, kind) : null;
  if (!kind || seconds == null) {
    return { ok: false, error: { code: 'invalid_audio' } };
  }
  if (seconds < limits.minSeconds) {
    return { ok: false, error: { code: 'audio_too_short' } };
  }
  if (seconds > limits.maxSeconds) {
    return { ok: false, error: { code: 'audio_too_long' } };
  }
  const sampleRate = kind.mime === 'audio/wav' ? wavRate(buffer) : undefined;
  return {
    ok: true,
    info: {
      mime: kind.mime,
      ext: kind.ext,
      durationSec: Math.round(seconds * 10) / 10,
      bytes: buffer.length,
      sha256: createHash('sha256').update(buffer).digest('hex'),
      ...(sampleRate ? { sampleRate } : {}),
    },
  };
}
