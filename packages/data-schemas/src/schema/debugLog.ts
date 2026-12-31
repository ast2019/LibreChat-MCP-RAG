import { Schema } from 'mongoose';
import type { IDebugLog } from '~/types';

/**
 * Redacted log lines kept across restarts: every line at the chosen level while debug mode is
 * on, warnings, errors and clip events at all times. Each line names the process start that
 * wrote it. Lines leave through the `expiresAt` TTL; a count cap is enforced by the writer.
 */
const debugLogSchema: Schema<IDebugLog> = new Schema<IDebugLog>(
  {
    at: { type: Date, required: true },
    level: { type: String, required: true, maxlength: 20 },
    source: {
      type: String,
      enum: ['debug', 'problems', 'clip', 'boot', 'http'],
      required: true,
    },
    message: { type: String, default: '', maxlength: 4000 },
    meta: { type: String, maxlength: 4000 },
    traceId: { type: String, maxlength: 100 },
    requestId: { type: String, maxlength: 100 },
    route: { type: String, maxlength: 300 },
    bootId: { type: String, required: true, maxlength: 64 },
    version: { type: String, maxlength: 40 },
    expiresAt: { type: Date, required: true },
  },
  { versionKey: false },
);

debugLogSchema.index({ at: -1, _id: -1 });
debugLogSchema.index({ level: 1, at: -1 });
debugLogSchema.index({ bootId: 1, at: -1 });
debugLogSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default debugLogSchema;
