import { Schema } from 'mongoose';
import type { IDebugBoot } from '~/types';

/** One api process start: version, last heartbeat, and how it ended when the next start could tell. */
const debugBootSchema: Schema<IDebugBoot> = new Schema<IDebugBoot>(
  {
    bootId: { type: String, required: true, unique: true, maxlength: 64 },
    version: { type: String, maxlength: 40 },
    node: { type: String, maxlength: 40 },
    pid: { type: Number },
    startedAt: { type: Date, required: true },
    lastSeenAt: { type: Date, required: true },
    endedAt: { type: Date, default: null },
    endReason: {
      type: String,
      enum: ['shutdown', 'crash', 'oom_suspected', 'killed_unknown', 'running', 'unknown'],
      default: 'running',
    },
    endDetail: { type: String, maxlength: 500 },
    lastRssMb: { type: Number },
    lastHeapUsedMb: { type: Number },
    heapLimitMb: { type: Number },
    memoryLimitMb: { type: Number, default: null },
    stats: { type: String, maxlength: 20_000 },
    expiresAt: { type: Date, required: true },
  },
  { versionKey: false },
);

debugBootSchema.index({ startedAt: -1 });
debugBootSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default debugBootSchema;
