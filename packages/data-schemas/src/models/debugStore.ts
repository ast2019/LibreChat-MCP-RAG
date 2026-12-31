import { Model } from 'mongoose';
import type * as t from '~/types';
import debugSettingSchema from '~/schema/debugSetting';
import debugShareSchema from '~/schema/debugShare';
import debugBootSchema from '~/schema/debugBoot';
import debugLogSchema from '~/schema/debugLog';

/** Debug mode's switch, share links, log lines and process starts; deployment-wide, no tenants. */
export function createDebugSettingModel(
  mongoose: typeof import('mongoose'),
): Model<t.IDebugSetting> {
  return (
    mongoose.models.DebugSetting ||
    mongoose.model<t.IDebugSetting>('DebugSetting', debugSettingSchema)
  );
}

export function createDebugShareModel(mongoose: typeof import('mongoose')): Model<t.IDebugShare> {
  return (
    mongoose.models.DebugShare || mongoose.model<t.IDebugShare>('DebugShare', debugShareSchema)
  );
}

export function createDebugLogModel(mongoose: typeof import('mongoose')): Model<t.IDebugLog> {
  return mongoose.models.DebugLog || mongoose.model<t.IDebugLog>('DebugLog', debugLogSchema);
}

export function createDebugBootModel(mongoose: typeof import('mongoose')): Model<t.IDebugBoot> {
  return mongoose.models.DebugBoot || mongoose.model<t.IDebugBoot>('DebugBoot', debugBootSchema);
}
