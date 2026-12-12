import { STUDIO_VOICE_ERROR_CODES } from 'librechat-data-provider';
import type { TranslationKeys } from '~/hooks';

const ERROR_KEYS: Record<(typeof STUDIO_VOICE_ERROR_CODES)[number], TranslationKeys> = {
  disabled: 'com_admin_voices_error_disabled',
  invalid_request: 'com_admin_voices_error_invalid_request',
  not_found: 'com_admin_voices_error_not_found',
  invalid_audio: 'com_admin_voices_error_invalid_audio',
  audio_too_short: 'com_admin_voices_error_audio_too_short',
  audio_too_long: 'com_admin_voices_error_audio_too_long',
  upload_too_large: 'com_admin_voices_error_upload_too_large',
  limit_reached: 'com_admin_voices_error_limit_reached',
  not_ready: 'com_admin_voices_error_not_ready',
  route_not_ready: 'com_admin_voices_error_route_not_ready',
  busy: 'com_admin_voices_error_busy',
  route_published: 'com_admin_voices_error_route_published',
  route_unavailable: 'com_admin_voices_error_route_unavailable',
  provider_failed: 'com_admin_voices_error_provider_failed',
  unsupported_lang: 'com_admin_voices_error_unsupported_lang',
  storage_failed: 'com_admin_voices_error_storage_failed',
  server_error: 'com_admin_voices_error_server_error',
};

/** The stable code an admin voice endpoint answered with, if the error carries one. */
export function voiceErrorCode(error: unknown): string | undefined {
  const code = (error as { response?: { data?: { error?: { code?: unknown } } } } | null)?.response
    ?.data?.error?.code;
  return typeof code === 'string' ? code : undefined;
}

/** The localization key for an error: a known code gets its own copy, anything else the generic one. */
export function voiceErrorKey(error: unknown): TranslationKeys {
  const code = voiceErrorCode(error) as keyof typeof ERROR_KEYS | undefined;
  return code != null && code in ERROR_KEYS
    ? ERROR_KEYS[code]
    : 'com_admin_voices_error_server_error';
}

/**
 * Route state codes a failed build reports, shown under the route badge. With a single route
 * offered, the copy does not point to another route.
 */
export function routeErrorKey(code?: string, single = false): TranslationKeys {
  if (single && code === 'unsupported_lang') {
    return 'com_admin_voices_error_unsupported_lang_single';
  }
  return voiceErrorKey({ response: { data: { error: { code } } } });
}
