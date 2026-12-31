import {
  SystemRoles,
  findPackGrants,
  hermesConfigSchema,
  resolveHermesAccess,
} from 'librechat-data-provider';
import type {
  THermesConfig,
  TEffectiveAccess,
  THermesStartupConfig,
} from 'librechat-data-provider';
import type { AppConfig } from '@librechat/data-schemas';
import { getBalanceConfig, readConfigSection } from '~/app/config';

/** The deployment's `hermes` settings; the defaults (off) when the section is absent or invalid. */
export function getHermesConfig(appConfig: AppConfig | null | undefined): THermesConfig {
  const parsed = hermesConfigSchema.safeParse(readConfigSection(appConfig, 'hermes') ?? {});
  return parsed.success ? parsed.data : hermesConfigSchema.parse({});
}

export interface HermesServiceTarget {
  /** The supervisor's control socket on the shared `hermes-run` volume */
  socketPath: string;
  token: string;
}

/**
 * Where the supervisor listens and the token it expects, from `HERMES_SERVICE_SOCKET` and
 * `HERMES_SERVICE_TOKEN`; null until both are set (the token needs 32 characters or more).
 */
export function getHermesService(
  env: Record<string, string | undefined> = process.env,
): HermesServiceTarget | null {
  const socketPath = env.HERMES_SERVICE_SOCKET?.trim();
  const token = env.HERMES_SERVICE_TOKEN?.trim();
  if (!socketPath || !socketPath.startsWith('/') || !token || token.length < 32) {
    return null;
  }
  return { socketPath, token };
}

export interface HermesUser {
  id?: string;
  _id?: unknown;
  role?: string;
  hermesAccess?: boolean | null;
  packId?: string;
}

/** The user's id as a string, or '' when the request has no user. */
export function hermesOwnerOf(user: HermesUser | null | undefined): string {
  const id = user?.id ?? user?._id;
  return id != null ? String(id) : '';
}

/**
 * Whether this user may have a Hermes Agent. Admins always may (the owner's rule); others need
 * their override or their current pack to include it. Off for everyone else.
 */
export function resolveUserHermesAccess(
  user: HermesUser | null | undefined,
  appConfig: AppConfig | null | undefined,
): TEffectiveAccess {
  const packs = getBalanceConfig(appConfig ?? undefined)?.packs;
  return resolveHermesAccess({
    isAdmin: user?.role === SystemRoles.ADMIN,
    override: user?.hermesAccess,
    packGrant: findPackGrants(packs, user?.packId)?.hermes,
  });
}

/** Whether the app may offer Hermes: on in the config, with the supervisor set up. */
export function getHermesStartupConfig(
  appConfig: AppConfig | null | undefined,
  env: Record<string, string | undefined> = process.env,
): THermesStartupConfig {
  return { enabled: getHermesConfig(appConfig).enabled && getHermesService(env) != null };
}

/** The deployment allows Hermes and this user has it; both are checked on every request. */
export function canUseHermes(
  user: HermesUser | null | undefined,
  appConfig: AppConfig | null | undefined,
  env: Record<string, string | undefined> = process.env,
): boolean {
  return (
    getHermesStartupConfig(appConfig, env).enabled &&
    resolveUserHermesAccess(user, appConfig).allowed
  );
}
