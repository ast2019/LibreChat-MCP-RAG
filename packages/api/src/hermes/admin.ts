import { logger, isValidObjectIdString } from '@librechat/data-schemas';
import type { TAdminHermesStatus } from 'librechat-data-provider';
import type { Response } from 'express';
import type { HermesServiceClient, HermesServiceStatus } from './client';
import type { ServerRequest } from '~/types/http';
import { getHermesConfig } from './config';

type AdminHandler = (req: ServerRequest, res: Response) => Promise<Response>;

export interface HermesAdminDeps {
  getClient: () => HermesServiceClient | null;
  /** Names and emails of the users who own instances */
  findUsersByIds: (
    ids: string[],
  ) => Promise<Array<{ _id: unknown; name?: string; email?: string }>>;
}

/**
 * The admin's Hermes panel: the server's RAM and CPU, every instance with its memory, CPU and
 * disk, and a stop and an erase for each one.
 */
export function createHermesAdminHandlers(deps: HermesAdminDeps): {
  getStatus: AdminHandler;
  stopInstance: AdminHandler;
  wipeInstance: AdminHandler;
} {
  async function getStatus(req: ServerRequest, res: Response): Promise<Response> {
    const config = getHermesConfig(req.config);
    const base: TAdminHermesStatus = {
      enabled: config.enabled,
      reachable: false,
      ram: null,
      cpu: null,
      container: null,
      limits: {
        maxInstances: config.maxInstances,
        idleMinutes: config.idleMinutes,
        instance: config.instance,
        capacity: config.capacity,
      },
      instances: [],
      checkedAt: Date.now(),
    };
    const client = deps.getClient();
    if (!client) {
      return res.status(200).json(base);
    }
    let status: HermesServiceStatus;
    try {
      status = await client.status();
    } catch (error) {
      logger.warn('[hermes] admin status unavailable:', (error as Error)?.message ?? error);
      return res.status(200).json(base);
    }
    const owners = status.instances.map((instance) => instance.owner);
    const users = owners.length > 0 ? await deps.findUsersByIds(owners).catch(() => []) : [];
    const byId = new Map(users.map((user) => [String(user._id), user]));
    return res.status(200).json({
      ...base,
      reachable: true,
      ram: status.load.ram,
      cpu: status.load.cpu,
      container: status.load.container,
      checkedAt: status.load.at,
      instances: status.instances.map((instance) => {
        const owner = byId.get(instance.owner);
        return {
          user: {
            id: instance.owner,
            ...(owner?.name && { name: owner.name }),
            ...(owner?.email && { email: owner.email }),
          },
          state: instance.state,
          ...(instance.reason && { reason: instance.reason }),
          rss: instance.rss,
          cpu: instance.cpu,
          processes: instance.processes,
          disk: instance.disk,
          ...(instance.startedAt != null && { startedAt: instance.startedAt }),
          ...(instance.lastActiveAt != null && { lastActiveAt: instance.lastActiveAt }),
        };
      }),
    } satisfies TAdminHermesStatus);
  }

  function readUser(req: ServerRequest): string | null {
    const { userId } = (req.params ?? {}) as { userId?: string };
    return typeof userId === 'string' && isValidObjectIdString(userId) ? userId : null;
  }

  async function stopInstance(req: ServerRequest, res: Response): Promise<Response> {
    const userId = readUser(req);
    if (!userId) {
      return res.status(400).json({ error: 'invalid_user' });
    }
    const client = deps.getClient();
    if (!client) {
      return res.status(503).json({ error: 'unavailable' });
    }
    try {
      return res.status(200).json({ stopped: await client.stop(userId, 'admin') });
    } catch (error) {
      logger.warn('[hermes] admin stop failed:', (error as Error)?.message ?? error);
      return res.status(503).json({ error: 'unavailable' });
    }
  }

  async function wipeInstance(req: ServerRequest, res: Response): Promise<Response> {
    const userId = readUser(req);
    if (!userId) {
      return res.status(400).json({ error: 'invalid_user' });
    }
    const client = deps.getClient();
    if (!client) {
      return res.status(503).json({ error: 'unavailable' });
    }
    try {
      return res.status(200).json({ wiped: await client.wipe(userId) });
    } catch (error) {
      logger.warn('[hermes] admin wipe failed:', (error as Error)?.message ?? error);
      return res.status(503).json({ error: 'unavailable' });
    }
  }

  return { getStatus, stopInstance, wipeInstance };
}
