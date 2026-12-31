import type { TClipStudioVoicesConfig, TStudioVoicesServiceHealth } from 'librechat-data-provider';
import type { ClipStudioRoute } from '@librechat/data-schemas';
import type { SelfhostedClient } from './selfhosted';
import type { StudioDb } from './types';
import { ROUTE_B_RETRYABLE_CODES } from './rebuild';

/** The `voices` section of a debug share: route B's services and its voices, no recordings. */
export interface VoicesDiagnostics {
  enabled: boolean;
  /** VOICES_SERVICE_URL and VOICES_SERVICE_TOKEN are set on the api */
  configured: boolean;
  /** Host name only */
  urlHost?: string;
  routes: ClipStudioRoute[];
  appVersion: string;
  timeoutSec: number;
  /** `GET /health?deep=1` of the voices service: versions, checkpoint, piper reachability */
  health: TStudioVoicesServiceHealth;
  /** Route B of the stored voices: counts by state, failures by stored code */
  routeB: {
    total: number;
    states: Record<string, number>;
    failures: Record<string, number>;
    /** Queued again by this version after a fixed failure */
    rebuiltThisVersion: number;
  };
  hints: string[];
}

function hostOf(url: string | undefined): string | undefined {
  try {
    return url ? new URL(url).hostname : undefined;
  } catch {
    return undefined;
  }
}

/** Why the voices service did not answer, by the client's stable code. */
function unreachableHint(code?: string): string {
  if (code === 'rejected') {
    return 'The voices service refused the token: VOICES_SERVICE_TOKEN on the api must equal SERVICE_HEX_64_VOICES of the voices service.';
  }
  if (code === 'not_found') {
    return 'The voices service has no deep health check: it runs an image older than 0.40.74; rebuild it (docker compose build voices piper).';
  }
  return `The voices service did not answer (${code ?? 'unavailable'}): check that the voices container is running and healthy.`;
}

const count = (into: Record<string, number>, key: string) => {
  into[key] = (into[key] ?? 0) + 1;
};

/** Collects the section; each part fails on its own into a hint, so this never throws. */
export async function collectVoicesDiagnostics(deps: {
  db: Pick<StudioDb, 'listClipStudioVoices'>;
  selfhosted: Pick<SelfhostedClient, 'health'>;
  configured: boolean;
  availableRoutes: ClipStudioRoute[];
  appVersion: string;
  config: TClipStudioVoicesConfig;
  env: Record<string, string | undefined>;
}): Promise<VoicesDiagnostics> {
  const hints: string[] = [];
  const health = await deps.selfhosted.health();
  const routeB: VoicesDiagnostics['routeB'] = {
    total: 0,
    states: {},
    failures: {},
    rebuiltThisVersion: 0,
  };
  try {
    for (const voice of await deps.db.listClipStudioVoices()) {
      routeB.total += 1;
      count(routeB.states, voice.routeB.state);
      if (voice.routeB.state === 'failed') {
        count(routeB.failures, voice.routeB.errorCode ?? 'unknown');
      }
      if (voice.routeB.autoRetryVersion === deps.appVersion) {
        routeB.rebuiltThisVersion += 1;
      }
    }
  } catch {
    hints.push('The stored studio voices could not be read from the database.');
  }

  if (!deps.config.enabled) {
    hints.push('Studio voices are off (clipTools.studioVoices.enabled is false).');
  }
  if (!deps.configured) {
    hints.push(
      'Route B is not configured on the api: set VOICES_SERVICE_URL (http://voices:3400) and VOICES_SERVICE_TOKEN (32+ characters, the same as the voices service).',
    );
  } else if (!health.reachable) {
    hints.push(unreachableHint(health.errorCode));
  } else {
    if (!health.engine?.checkpoint) {
      hints.push(
        'The voices service is up but its converter did not load: the image is broken; rebuild it and read the build log of smoke.py --engine.',
      );
    }
    if (!health.piper?.reachable) {
      hints.push(
        'The voices service cannot reach the piper service (base Persian speech): check the piper container and PIPER_SERVICE_TOKEN on both.',
      );
    }
  }
  const retryable = ROUTE_B_RETRYABLE_CODES.reduce(
    (sum, code) => sum + (routeB.failures[code] ?? 0),
    0,
  );
  if (routeB.failures.rejected) {
    hints.push(
      'Route B builds failed as rejected: the service answered 4xx (bad_audio before 0.40.64, or a bad recording). The api log line "studio voice build failed ... detail=<code>" names the service code.',
    );
  }
  if (retryable > 0 && health.ok) {
    hints.push(
      `${retryable} voice(s) have a failed route B that may build now: press «ساخت دوبارهٔ همه» in the back office «صداها».`,
    );
  }
  if (deps.config.selfhosted.timeoutSec < 60) {
    hints.push(
      `clipTools.studioVoices.selfhosted.timeoutSec is ${deps.config.selfhosted.timeoutSec} s; embedding a long recording on CPU may need more.`,
    );
  }
  return {
    enabled: deps.config.enabled,
    configured: deps.configured,
    ...(hostOf(deps.env.VOICES_SERVICE_URL)
      ? { urlHost: hostOf(deps.env.VOICES_SERVICE_URL) }
      : {}),
    routes: deps.availableRoutes,
    appVersion: deps.appVersion,
    timeoutSec: deps.config.selfhosted.timeoutSec,
    health,
    routeB,
    hints,
  };
}
