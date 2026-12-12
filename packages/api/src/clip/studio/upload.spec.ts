import { clipStudioVoicesSchema } from 'librechat-data-provider';
import { mp3, wav } from '../audio.fixture';
import { inspectRecording } from './upload';

const limits = clipStudioVoicesSchema.parse({ minSeconds: 10, maxSeconds: 60, maxUploadMb: 1 });

describe('inspectRecording', () => {
  it('accepts a real WAV by its bytes and reports hash, length and sample rate', () => {
    const result = inspectRecording(wav(20), limits);
    expect(result).toMatchObject({
      ok: true,
      info: { mime: 'audio/wav', ext: 'wav', durationSec: 20, sampleRate: 8000 },
    });
    expect(result.ok && result.info.sha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it('accepts an MP3 and ignores any claimed name or type', () => {
    const result = inspectRecording(mp3(800), limits);
    expect(result).toMatchObject({ ok: true, info: { mime: 'audio/mpeg', ext: 'mp3' } });
  });

  it('refuses bytes that are not audio, whatever they are named', () => {
    expect(inspectRecording(Buffer.from('MZ not audio at all'.repeat(100)), limits)).toEqual({
      ok: false,
      error: { code: 'invalid_audio' },
    });
    expect(inspectRecording(Buffer.alloc(0), limits).ok).toBe(false);
  });

  it('refuses a recording that is too short or too long', () => {
    expect(inspectRecording(wav(5), limits)).toEqual({
      ok: false,
      error: { code: 'audio_too_short' },
    });
    expect(inspectRecording(wav(120), { ...limits, maxUploadMb: 5 })).toEqual({
      ok: false,
      error: { code: 'audio_too_long' },
    });
  });

  it('refuses a file over the size limit before reading it', () => {
    expect(inspectRecording(Buffer.alloc(1024 * 1024 + 1), limits)).toEqual({
      ok: false,
      error: { code: 'upload_too_large' },
    });
  });
});
