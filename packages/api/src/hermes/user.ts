import { logger } from '@librechat/data-schemas';
import type { THermesRefusal, THermesStatus, THermesStreamEvent } from 'librechat-data-provider';
import type { Response } from 'express';
import type { HermesServiceClient, HermesServiceInstance } from './client';
import type { ServerRequest } from '~/types/http';
import { canUseHermes, getHermesConfig, getHermesService, hermesOwnerOf } from './config';
import { createSseReader, toHermesStreamEvent } from './stream';
import { getBalanceConfig } from '~/app/config';
import { HermesServiceError } from './client';
import { mintHermesLlmKey } from './token';

type Handler = (req: ServerRequest, res: Response) => Promise<Response | void>;

/** Characters of one message; longer ones are refused, not cut. */
export const HERMES_MAX_MESSAGE = 20_000;

/** Every message of a user goes to one named Hermes conversation, kept by Hermes itself. */
const CONVERSATION = 'hivegpt';

const SSE_HEADERS = {
  'Content-Encoding': 'identity',
  'Content-Type': 'text/event-stream',
  'Cache-Control': 'no-cache, no-transform',
  Connection: 'keep-alive',
  'X-Accel-Buffering': 'no',
};

/** Supervisor codes the page may see; anything else is reported as `unavailable`. */
const PUBLIC_REFUSALS: ReadonlySet<string> = new Set<THermesRefusal>([
  'capacity',
  'server_full',
  'disk_full',
  'start_failed',
  'busy',
]);

/** The code a failure reaches the page with. */
export function publicRefusal(error: unknown): THermesRefusal {
  if (error instanceof HermesServiceError && PUBLIC_REFUSALS.has(error.code)) {
    return error.code as THermesRefusal;
  }
  return 'unavailable';
}

/** The status a refusal answers with. */
function statusOf(code: THermesRefusal): number {
  switch (code) {
    case 'not_allowed':
      return 403;
    case 'busy':
      return 409;
    case 'insufficient_credit':
      return 402;
    case 'disk_full':
      return 507;
    default:
      return 503;
  }
}

/** What the owner's page shows of an instance. */
export function toHermesStatus(
  instance: HermesServiceInstance | null,
  hasData: boolean,
  idleMinutes: number,
): THermesStatus {
  if (!instance) {
    return { state: hasData ? 'sleeping' : 'stopped', hasData, idleMinutes };
  }
  const state =
    instance.state === 'stopped' && instance.reason === 'idle' ? 'sleeping' : instance.state;
  const reason = instance.reason as THermesStatus['reason'] | undefined;
  return { state, ...(reason && { reason }), hasData: hasData || state !== 'stopped', idleMinutes };
}

export interface HermesUserDeps {
  getClient: () => HermesServiceClient | null;
  /** The user's credits; with balances on, a message needs more than zero */
  getBalance?: (userId: string) => Promise<number | null>;
  env?: Record<string, string | undefined>;
}

/**
 * The signed-in user's own Hermes Agent: its state, starting it, one message at a time as an
 * event stream, stopping it, and erasing it. Every route checks the deployment switch and the
 * user's access first; the supervisor is keyed by the user's id, so nobody reaches another's.
 */
export function createHermesUserHandlers(deps: HermesUserDeps): {
  getStatus: Handler;
  start: Handler;
  chat: Handler;
  stop: Handler;
  reset: Handler;
} {
  const env = deps.env ?? process.env;

  /** The user's id and the supervisor client, or the refusal already sent. */
  function admit(
    req: ServerRequest,
    res: Response,
  ): { owner: string; client: HermesServiceClient } | null {
    const owner = hermesOwnerOf(req.user);
    if (!owner || !canUseHermes(req.user, req.config, env)) {
      res.status(403).json({ error: 'not_allowed' });
      return null;
    }
    const client = deps.getClient();
    if (!client) {
      res.status(503).json({ error: 'unavailable' });
      return null;
    }
    return { owner, client };
  }

  function refuse(res: Response, error: unknown, label: string): Response {
    const code = publicRefusal(error);
    if (code === 'unavailable') {
      logger.warn(`[hermes] ${label} failed:`, (error as Error)?.message ?? error);
    }
    return res.status(statusOf(code)).json({ error: code });
  }

  async function startFor(req: ServerRequest, owner: string, client: HermesServiceClient) {
    const config = getHermesConfig(req.config);
    const token = getHermesService(env)?.token ?? '';
    return client.start(owner, {
      llmKey: mintHermesLlmKey(owner, token),
      model: config.llm.model,
      memoryMb: config.instance.memoryMb,
      cpus: config.instance.cpus,
      pids: config.instance.pids,
      diskMb: config.instance.diskMb,
      serverLimit: config.maxInstances,
      ram: config.capacity.ram,
      cpu: config.capacity.cpu,
      idleMs: Math.round(config.idleMinutes * 60_000),
    });
  }

  async function getStatus(req: ServerRequest, res: Response) {
    const admitted = admit(req, res);
    if (!admitted) {
      return;
    }
    const idleMinutes = getHermesConfig(req.config).idleMinutes;
    try {
      const { instance, hasData } = await admitted.client.instance(admitted.owner);
      return res.status(200).json(toHermesStatus(instance, hasData, idleMinutes));
    } catch (error) {
      logger.warn('[hermes] status failed:', (error as Error)?.message ?? error);
      return res.status(200).json({
        state: 'error',
        reason: 'unavailable',
        hasData: false,
        idleMinutes,
      } satisfies THermesStatus);
    }
  }

  async function start(req: ServerRequest, res: Response) {
    const admitted = admit(req, res);
    if (!admitted) {
      return;
    }
    try {
      const instance = await startFor(req, admitted.owner, admitted.client);
      return res
        .status(200)
        .json(toHermesStatus(instance, true, getHermesConfig(req.config).idleMinutes));
    } catch (error) {
      return refuse(res, error, 'start');
    }
  }

  async function chat(req: ServerRequest, res: Response) {
    const admitted = admit(req, res);
    if (!admitted) {
      return;
    }
    const text = (req.body as { text?: unknown } | undefined)?.text;
    if (typeof text !== 'string' || text.trim() === '' || text.length > HERMES_MAX_MESSAGE) {
      return res.status(400).json({ error: 'invalid_message' });
    }
    if (deps.getBalance && getBalanceConfig(req.config)?.enabled === true) {
      const balance = await deps.getBalance(admitted.owner).catch(() => null);
      if (balance != null && balance <= 0) {
        return res.status(402).json({ error: 'insufficient_credit' });
      }
    }
    const abort = new AbortController();
    let stream;
    try {
      await startFor(req, admitted.owner, admitted.client);
      stream = await admitted.client.chat(
        admitted.owner,
        { text, conversation: CONVERSATION },
        abort.signal,
      );
    } catch (error) {
      return refuse(res, error, 'chat');
    }

    res.writeHead(200, SSE_HEADERS);
    res.flushHeaders?.();
    const send = (event: THermesStreamEvent) => res.write(`data: ${JSON.stringify(event)}\n\n`);
    let ended = false;
    res.on('close', () => {
      if (!ended) {
        abort.abort();
        stream.destroy();
      }
    });
    const reader = createSseReader();
    const decoder = new TextDecoder();
    const relay = (events: ReturnType<typeof reader.push>) => {
      for (const event of events) {
        const out = toHermesStreamEvent(event);
        if (!out || ended) {
          continue;
        }
        send(out);
        if (out.type === 'done' || out.type === 'error') {
          ended = true;
        }
      }
    };
    try {
      for await (const chunk of stream) {
        relay(reader.push(decoder.decode(chunk as Buffer, { stream: true })));
      }
      relay(reader.end());
    } catch (error) {
      if (!abort.signal.aborted) {
        logger.warn('[hermes] chat stream ended early:', (error as Error)?.message ?? error);
      }
    }
    if (!ended && !abort.signal.aborted) {
      ended = true;
      send({ type: 'error', code: 'failed' });
    }
    ended = true;
    res.end();
  }

  async function stop(req: ServerRequest, res: Response) {
    const admitted = admit(req, res);
    if (!admitted) {
      return;
    }
    try {
      await admitted.client.stop(admitted.owner, 'user');
      const { instance, hasData } = await admitted.client.instance(admitted.owner);
      return res
        .status(200)
        .json(toHermesStatus(instance, hasData, getHermesConfig(req.config).idleMinutes));
    } catch (error) {
      return refuse(res, error, 'stop');
    }
  }

  async function reset(req: ServerRequest, res: Response) {
    const admitted = admit(req, res);
    if (!admitted) {
      return;
    }
    try {
      await admitted.client.wipe(admitted.owner);
      return res.status(200).json({
        state: 'stopped',
        hasData: false,
        idleMinutes: getHermesConfig(req.config).idleMinutes,
      } satisfies THermesStatus);
    } catch (error) {
      return refuse(res, error, 'reset');
    }
  }

  return { getStatus, start, chat, stop, reset };
}
