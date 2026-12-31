import { logger } from '@librechat/data-schemas';
import type { TClipStudioVoicesConfig } from 'librechat-data-provider';
import type { ClipStudioVoiceRecord } from '@librechat/data-schemas';
import type { RecordAuditEntry } from '~/admin/audit';
import type { StudioBuildDeps } from './types';
import { recordSystemAuditEntry } from '~/admin/audit';
import { buildStudioVoice } from './build';

/**
 * Route B failure codes that a newer version may have fixed, as they are stored: the service's
 * `bad_audio` and other 4xx answers are `rejected` (every build from 0.40.53 to 0.40.63 failed
 * so), `internal`, a 5xx or an unreachable service is `unavailable`, and a deadline is `timeout`.
 * `unsupported_lang`, `unconfigured`, `quota` and `not_found` are not retried by themselves.
 */
export const ROUTE_B_RETRYABLE_CODES = ['rejected', 'unavailable', 'timeout'] as const;

/** Route B failures the «ساخت دوبارهٔ همه» button rebuilds: every one but an unsupported language. */
const NEVER_REBUILT = new Set(['unsupported_lang']);

/** A failed route B that may be built again (not the published route, not an English recording). */
const rebuildable = (voice: ClipStudioVoiceRecord): boolean =>
  voice.routeB.state === 'failed' &&
  voice.lang === 'fa' &&
  !(voice.published && voice.chosenRoute === 'b') &&
  !NEVER_REBUILT.has(voice.routeB.errorCode ?? '');

export interface RouteBRebuildDeps extends StudioBuildDeps {
  /** Runs a build after the caller moves on; failures are logged, never thrown */
  background: (work: Promise<unknown>) => void;
  /** Called after each queued build finishes (the wizard catalogue reads ready voices) */
  onBuilt?: () => void;
}

const run = (
  deps: RouteBRebuildDeps,
  config: TClipStudioVoicesConfig,
  voice: ClipStudioVoiceRecord,
): void =>
  deps.background(
    buildStudioVoice(deps, config, voice, ['b'], { claimed: true }).then(() => deps.onBuilt?.()),
  );

/**
 * After an upgrade: queues route B again for every voice whose route B failed with a code a
 * newer version may have fixed, once per voice per app version (the version is stored on the
 * voice by the same atomic claim, so a restart, a second process or the panel's next list never
 * queues it twice). Each queued voice is audited as `clip_voice.auto_rebuilt` (actor: system).
 * Resolves the ids that were queued.
 */
export async function rebuildRouteBAfterUpgrade(
  deps: RouteBRebuildDeps & { recordAuditEntry?: RecordAuditEntry },
  config: TClipStudioVoicesConfig,
  version: string,
): Promise<string[]> {
  if (!config.enabled || !version || version === '0.0.0') {
    return [];
  }
  const queued: string[] = [];
  for (const voice of await deps.db.listClipStudioVoices()) {
    const code = voice.routeB.errorCode ?? '';
    if (
      !rebuildable(voice) ||
      voice.routeB.autoRetryVersion === version ||
      !(ROUTE_B_RETRYABLE_CODES as readonly string[]).includes(code)
    ) {
      continue;
    }
    if (
      !(await deps.db.claimClipStudioVoiceAutoRebuild(voice.id, version, ROUTE_B_RETRYABLE_CODES))
    ) {
      continue;
    }
    queued.push(voice.id);
    logger.info(
      `[clip] studio voice route B queued again after upgrade id=${voice.id} version=${version} previous=${code}`,
    );
    await recordSystemAuditEntry(
      deps.recordAuditEntry,
      {
        action: 'clip_voice.auto_rebuilt',
        outcome: 'success',
        actor: { type: 'system', name: 'studio voices upgrade rebuild' },
        target: { type: 'clip_voice', id: voice.id, name: voice.label },
        metadata: { route: 'b', version, previousCode: code },
        tenantId: undefined,
      },
      '[adminVoices]',
    );
    run(deps, config, voice);
  }
  return queued;
}

/**
 * The «ساخت دوبارهٔ همه» button: queues route B again for every failed one, whatever the code
 * (but an unsupported language, or a route that is busy). Resolves the ids that were queued.
 */
export async function rebuildFailedRouteB(
  deps: RouteBRebuildDeps,
  config: TClipStudioVoicesConfig,
): Promise<ClipStudioVoiceRecord[]> {
  const queued: ClipStudioVoiceRecord[] = [];
  for (const voice of await deps.db.listClipStudioVoices()) {
    if (!rebuildable(voice) || !(await deps.db.beginClipStudioVoiceRoute(voice.id, 'b'))) {
      continue;
    }
    queued.push(voice);
    run(deps, config, voice);
  }
  return queued;
}
