import type { AppConfig } from '@librechat/data-schemas';
import type { HermesServiceClient } from './client';
import { getHermesConfig, getHermesService } from './config';

/** The `hermes` section of a debug share: no user ids, names, keys or message text. */
export interface HermesShareSection {
  /** `hermes.enabled` in the yaml */
  enabled: boolean;
  /** `HERMES_SERVICE_SOCKET` and `HERMES_SERVICE_TOKEN` are set in the api */
  configured: boolean;
  healthOk?: boolean;
  instances?: { total: number; byState: Record<string, number> };
  load?: { ramPercent: number | null; cpuPercent: number | null; containerPercent: number | null };
  limits: { maxInstances: number; idleMinutes: number; memoryMb: number; cpus: number };
  hints: string[];
}

/**
 * Builds the `hermes` section: configured or not, the supervisor's health, how many instances
 * are in each state, the load, and plain-language hints. Never throws.
 */
export async function getHermesShareSection({
  appConfig,
  getClient,
  env = process.env,
}: {
  appConfig: AppConfig | null | undefined;
  getClient: () => HermesServiceClient | null;
  env?: Record<string, string | undefined>;
}): Promise<HermesShareSection> {
  const config = getHermesConfig(appConfig);
  const section: HermesShareSection = {
    enabled: config.enabled,
    configured: getHermesService(env) != null,
    limits: {
      maxInstances: config.maxInstances,
      idleMinutes: config.idleMinutes,
      memoryMb: config.instance.memoryMb,
      cpus: config.instance.cpus,
    },
    hints: [],
  };
  if (!section.enabled) {
    section.hints.push('hermes.enabled is false in the yaml: nobody sees Hermes.');
  }
  if (!section.configured) {
    section.hints.push(
      'HERMES_SERVICE_SOCKET or HERMES_SERVICE_TOKEN (32+ characters) is missing in the api environment.',
    );
    return section;
  }
  const client = getClient();
  if (!client) {
    section.hints.push('The Hermes client could not be built.');
    return section;
  }
  try {
    const status = await client.status();
    section.healthOk = true;
    const byState: Record<string, number> = {};
    for (const instance of status.instances) {
      byState[instance.state] = (byState[instance.state] ?? 0) + 1;
    }
    section.instances = { total: status.instances.length, byState };
    section.load = {
      ramPercent: status.load.ram?.percent ?? null,
      cpuPercent: status.load.cpu ?? null,
      containerPercent: status.load.container?.percent ?? null,
    };
    if ((byState.error ?? 0) > 0) {
      section.hints.push(
        'Some instances are in error: read the hermes service log (Coolify → hermes → Logs) for "[hermes]" lines.',
      );
    }
    const memory = Math.max(section.load.ramPercent ?? 0, section.load.containerPercent ?? 0);
    if (memory >= config.capacity.ram) {
      section.hints.push(
        `Memory is at ${memory}%: new instances are refused (limit ${config.capacity.ram}%).`,
      );
    }
  } catch {
    section.healthOk = false;
    section.hints.push(
      'The supervisor did not answer on its socket: check that the hermes service is running and that the api mounts the hermes-run volume.',
    );
  }
  return section;
}
