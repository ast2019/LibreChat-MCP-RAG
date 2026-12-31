import { Schema } from 'mongoose';
import type { IDebugShare } from '~/types';

/** A debug share link: its code's hash, the code sealed for the admin tab, and its validity. */
const debugShareSchema: Schema<IDebugShare> = new Schema<IDebugShare>({
  hash: { type: String, required: true, unique: true },
  sealed: { type: String, maxlength: 1000 },
  scope: { type: String, enum: ['session', 'standalone'], required: true },
  createdBy: { type: String, maxlength: 100 },
  createdAt: { type: Date, required: true },
  expiresAt: { type: Date, default: null },
  revokedAt: { type: Date, default: null },
  revokedReason: { type: String, maxlength: 50 },
  lastUsedAt: { type: Date, default: null },
  uses: { type: Number, default: 0, min: 0 },
  purgeAt: { type: Date, default: null },
});

debugShareSchema.index({ createdAt: -1 });
/** Only expired or revoked links carry `purgeAt`; a link without expiry stays */
debugShareSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

export default debugShareSchema;
