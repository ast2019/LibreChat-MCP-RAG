import { Schema } from 'mongoose';
import type { IClipStudioVoice } from '~/types';

const sample = new Schema({ mime: String, base64: String }, { _id: false });
const route = {
  state: { type: String, enum: ['idle', 'building', 'ready', 'failed'], default: 'idle' },
  errorCode: { type: String },
};

/**
 * A studio voice: the owner's recording (kept on disk, privately; only its name and hash live
 * here), the two build routes with their state, the two listening samples and the choice that
 * is published. Platform-wide data: no tenant isolation.
 */
const clipStudioVoiceSchema: Schema<IClipStudioVoice> = new Schema<IClipStudioVoice>(
  {
    id: { type: String, required: true, unique: true },
    label: { type: String, required: true },
    lang: { type: String, enum: ['fa', 'en'], required: true },
    gender: { type: String, enum: ['female', 'male'], required: true },
    tone: { type: String },
    age: { type: String, enum: ['young', 'adult', 'senior'] },
    /** Route B's base voice (a Piper voice id); absent = by gender */
    baseVoice: { type: String },
    status: { type: String, enum: ['draft', 'building', 'ready', 'failed'], default: 'draft' },
    published: { type: Boolean, default: false, index: true },
    chosenRoute: { type: String, enum: ['a', 'b', null], default: null },
    recording: {
      fileName: { type: String, required: true },
      sha256: { type: String, required: true },
      mime: { type: String, required: true },
      durationSec: { type: Number, required: true },
      bytes: { type: Number, required: true },
      sampleRate: { type: Number },
    },
    routeA: { ...route, elevenVoiceId: { type: String } },
    /** autoRetryVersion: the app version that queued route B again after a fixed failure */
    routeB: { ...route, autoRetryVersion: { type: String } },
    hasSample: { a: { type: Boolean, default: false }, b: { type: Boolean, default: false } },
    samples: { a: { type: sample }, b: { type: sample } },
  },
  { timestamps: true },
);

export default clipStudioVoiceSchema;
