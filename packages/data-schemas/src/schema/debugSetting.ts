import { Schema } from 'mongoose';
import type { IDebugSetting } from '~/types';

/** The debug switch: one document (`key: 'mode'`) while debug mode is on, none while it is off. */
const debugSettingSchema: Schema<IDebugSetting> = new Schema<IDebugSetting>({
  key: { type: String, required: true, unique: true },
  level: { type: String, required: true },
  enabledBy: { type: String, required: true, maxlength: 200 },
  enabledAt: { type: Date, required: true },
  enabledUntil: { type: Date, default: null },
});

export default debugSettingSchema;
