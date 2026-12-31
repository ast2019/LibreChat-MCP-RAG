import { SystemRoles, findPackGrants, resolveHermesAccess } from 'librechat-data-provider';
import type { TStartupConfig, TUser } from 'librechat-data-provider';
import type { TranslationKeys } from '~/hooks/useLocalize';

/**
 * Whether this user sees Hermes: set up on this deployment, and the user's own access (an
 * admin always, else the user's switch or the current pack). The server checks the same.
 */
export function canUseHermes(
  startupConfig: Pick<TStartupConfig, 'hermes' | 'balance'> | undefined,
  user: Pick<TUser, 'role' | 'hermesAccess' | 'packId'> | undefined,
): boolean {
  if (startupConfig?.hermes?.enabled !== true || !user) {
    return false;
  }
  return resolveHermesAccess({
    isAdmin: user.role === SystemRoles.ADMIN,
    override: user.hermesAccess,
    packGrant: findPackGrants(startupConfig.balance?.packs, user.packId)?.hermes,
  }).allowed;
}

const ERROR_KEYS: Record<string, TranslationKeys> = {
  capacity: 'com_hermes_error_capacity',
  server_full: 'com_hermes_error_capacity',
  not_allowed: 'com_hermes_not_allowed',
  disk_full: 'com_hermes_error_disk_full',
  busy: 'com_hermes_error_busy',
  insufficient_credit: 'com_hermes_error_credit',
  start_failed: 'com_hermes_error_start_failed',
  memory: 'com_hermes_error_memory',
  disk: 'com_hermes_error_disk_full',
  crashed: 'com_hermes_error_crashed',
};

/** The copy for a refusal or failure code; anything unknown reads as «not available now». */
export function hermesErrorKey(code: string): TranslationKeys {
  return ERROR_KEYS[code] ?? 'com_hermes_error_unavailable';
}

const TOOL_KEYS: Array<[RegExp, TranslationKeys]> = [
  [/^(terminal|process)/, 'com_hermes_tool_terminal'],
  [/^(read_file|write_file|patch|search_files|search)/, 'com_hermes_tool_file'],
  [/^web_/, 'com_hermes_tool_web'],
  [/^memory/, 'com_hermes_tool_memory'],
  [/^skill/, 'com_hermes_tool_skills'],
];

/** What the page says while Hermes uses a tool; the tool's own name is not shown. */
export function hermesToolKey(name: string): TranslationKeys {
  return TOOL_KEYS.find(([pattern]) => pattern.test(name))?.[1] ?? 'com_hermes_tool_other';
}
