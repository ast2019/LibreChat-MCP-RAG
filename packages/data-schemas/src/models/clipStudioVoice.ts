import { Model } from 'mongoose';
import type * as t from '~/types';
import clipStudioVoiceSchema from '~/schema/clipStudioVoice';

/** Platform-wide data: no tenant isolation, the owner's voices serve every user. */
export function createClipStudioVoiceModel(
  mongoose: typeof import('mongoose'),
): Model<t.IClipStudioVoice> {
  return (
    mongoose.models.ClipStudioVoice ||
    mongoose.model<t.IClipStudioVoice>('ClipStudioVoice', clipStudioVoiceSchema)
  );
}
