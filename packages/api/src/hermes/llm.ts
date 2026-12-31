import { logger } from '@librechat/data-schemas';
import type { AppConfig, IUser } from '@librechat/data-schemas';
import type { THermesConfig } from 'librechat-data-provider';
import type { Request, Response } from 'express';
import type { MediaBilling, MediaCharge } from '~/media/billing';
import type { ServerRequest } from '~/types/http';
import type { HermesTokenUsage } from './stream';
import { resolveCustomEndpointTokenConfig } from '~/endpoints/custom/initialize';
import { createSseReader, readCompletionText, readUsage } from './stream';
import { getHermesConfig, resolveUserHermesAccess } from './config';
import { resolveSpeechEndpoint } from '~/speech/config';
import { readHermesLlmKey, sameSecret } from './token';
import { getCustomEndpointConfig } from '~/app/config';
import { getSafeErrorMetadata } from '~/utils/errors';
import { isUserProvided } from '~/utils';

/** Transaction context of a Hermes Agent's model calls. */
export const HERMES_LLM_CONTEXT = 'hermes';

/** The model name Hermes is told about; the real model is set by the yaml. */
export const HERMES_MODEL_ALIAS = 'hivegpt-hermes';

/** Header the `hermes_egress` forwarder adds (`HERMES_EGRESS_TOKEN`); only that service has it. */
export const HERMES_EGRESS_HEADER = 'x-hermes-egress';

/** Tokens assumed for a text before the call: Persian is token-heavy, so two characters each. */
const tokensOf = (text: string): number => Math.ceil(text.length / 2);

/** Request fields passed on to the model; anything else (routing, plugins, models) is dropped. */
const PASSED_FIELDS = [
  'messages',
  'tools',
  'tool_choice',
  'parallel_tool_calls',
  'temperature',
  'top_p',
  'stop',
  'response_format',
  'reasoning',
  'reasoning_effort',
  'seed',
] as const;

type TokenConfig = Record<string, Record<string, number>>;

export interface HermesLlmUser {
  _id?: unknown;
  id?: string;
  role?: string;
  hermesAccess?: boolean | null;
  packId?: string;
  tenantId?: string;
}

export interface HermesLlmDeps {
  getAppConfig: () => Promise<AppConfig | undefined>;
  findUser: (userId: string) => Promise<HermesLlmUser | null>;
  billing: Pick<MediaBilling, 'hold' | 'record'>;
  /** Chat billing's rate lookup (`getMultiplier` of the transaction methods) */
  getMultiplier: (params: {
    model?: string;
    endpoint?: string;
    tokenType?: 'prompt' | 'completion';
    endpointTokenConfig?: TokenConfig;
  }) => number;
  /** Defaults to chat's custom-endpoint price resolution */
  getEndpointTokenConfig?: (
    appConfig: AppConfig,
    user: HermesLlmUser,
    endpoint: string,
  ) => Promise<TokenConfig | undefined>;
  fetch?: typeof fetch;
  env?: Record<string, string | undefined>;
  now?: () => number;
}

/** OpenAI-shaped error body; the code is all Hermes (and its logs) learn. */
const fail = (res: Response, status: number, code: string) =>
  res.status(status).json({ error: { message: code, type: code, code } });

/** The body sent to the model: the yaml's model, a capped output, usage asked for, the user. */
export function buildUpstreamBody(
  body: Record<string, unknown>,
  config: THermesConfig,
  userId: string,
  provider?: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const field of PASSED_FIELDS) {
    if (body[field] !== undefined) {
      out[field] = body[field];
    }
  }
  const asked = Number(body.max_tokens ?? body.max_completion_tokens);
  const max = config.llm.maxOutputTokens;
  out.max_tokens = Number.isFinite(asked) && asked > 0 ? Math.min(Math.floor(asked), max) : max;
  out.model = config.llm.model;
  out.stream = body.stream === true;
  if (out.stream) {
    out.stream_options = { include_usage: true };
  }
  out.usage = { include: true };
  out.user = userId;
  if (provider) {
    out.provider = provider;
  }
  return out;
}

/** A per-user window of call times, so a looping agent cannot make unlimited calls. */
export function createCallLimiter(now: () => number = Date.now) {
  const calls = new Map<string, number[]>();
  return (userId: string, perMinute: number): boolean => {
    const at = now();
    const recent = (calls.get(userId) ?? []).filter((time) => at - time < 60_000);
    if (recent.length >= perMinute) {
      calls.set(userId, recent);
      return false;
    }
    recent.push(at);
    calls.set(userId, recent);
    return true;
  };
}

/** Removes fields that name the host or its routing from an answer before Hermes sees it. */
function scrub(payload: Record<string, unknown>): Record<string, unknown> {
  const { provider: _provider, ...rest } = payload;
  return { ...rest, model: HERMES_MODEL_ALIAS };
}

/**
 * The model endpoint each user's Hermes calls (`/api/hermes/llm/v1`). Only the `hermes_egress`
 * forwarder can reach it with the egress header; the bearer key names the user. Each call checks
 * the user's current access, holds credits for the estimate, sends the yaml's model with the
 * platform key (which never enters the container), and charges the tokens used at chat's rates.
 */
export function createHermesLlmHandlers(deps: HermesLlmDeps): {
  models: (req: Request, res: Response) => Promise<Response>;
  chatCompletions: (req: Request, res: Response) => Promise<Response | void>;
} {
  const env = deps.env ?? process.env;
  const doFetch = deps.fetch ?? fetch;
  const allowCall = createCallLimiter(deps.now);

  /** The calling user and the deployment's config, or the refusal already sent. */
  async function admit(
    req: Request,
    res: Response,
  ): Promise<{
    user: HermesLlmUser;
    userId: string;
    appConfig: AppConfig;
    config: THermesConfig;
  } | null> {
    const secret = env.HERMES_SERVICE_TOKEN?.trim() ?? '';
    const egress = env.HERMES_EGRESS_TOKEN?.trim() ?? '';
    if (
      secret.length < 32 ||
      egress.length < 32 ||
      !sameSecret(req.get(HERMES_EGRESS_HEADER), egress)
    ) {
      fail(res, 401, 'unauthorized');
      return null;
    }
    const bearer = /^Bearer (.+)$/.exec(req.get('authorization') ?? '')?.[1];
    const userId = readHermesLlmKey(bearer, secret);
    if (!userId) {
      fail(res, 401, 'unauthorized');
      return null;
    }
    const appConfig = await deps.getAppConfig();
    const config = getHermesConfig(appConfig);
    if (!appConfig || !config.enabled) {
      fail(res, 403, 'not_allowed');
      return null;
    }
    const user = await deps.findUser(userId);
    if (!user || !resolveUserHermesAccess(user, appConfig).allowed) {
      fail(res, 403, 'not_allowed');
      return null;
    }
    return { user, userId, appConfig, config };
  }

  async function tokenConfig(
    appConfig: AppConfig,
    user: HermesLlmUser,
    endpoint: string,
  ): Promise<TokenConfig | undefined> {
    if (deps.getEndpointTokenConfig) {
      return deps.getEndpointTokenConfig(appConfig, user, endpoint);
    }
    const endpointConfig = getCustomEndpointConfig({ endpoint, appConfig });
    const resolved = resolveSpeechEndpoint(appConfig, endpoint);
    if (!endpointConfig || !resolved) {
      return undefined;
    }
    return resolveCustomEndpointTokenConfig({
      endpoint,
      endpointConfig,
      apiKey: resolved.apiKey,
      baseURL: resolved.baseURL,
      resolvedBaseURL: resolved.baseURL,
      userProvidesURL: isUserProvided(endpointConfig.baseURL ?? ''),
      appConfig,
      user: user as Partial<IUser>,
    });
  }

  async function models(req: Request, res: Response): Promise<Response> {
    const admitted = await admit(req, res);
    if (!admitted) {
      return res;
    }
    return res.status(200).json({
      object: 'list',
      data: [{ id: HERMES_MODEL_ALIAS, object: 'model', owned_by: 'hivegpt' }],
    });
  }

  async function chatCompletions(req: Request, res: Response): Promise<Response | void> {
    const admitted = await admit(req, res);
    if (!admitted) {
      return;
    }
    const { user, userId, appConfig, config } = admitted;
    if (!allowCall(userId, config.llm.callsPerMinute)) {
      return fail(res, 429, 'rate_limited');
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (!Array.isArray(body.messages) || body.messages.length === 0) {
      return fail(res, 400, 'invalid_request');
    }
    const endpoint = config.llm.endpoint;
    const target = resolveSpeechEndpoint(appConfig, endpoint);
    if (!target) {
      logger.warn(`[hermes] model endpoint "${endpoint}" is not set up`);
      return fail(res, 503, 'unavailable');
    }

    let etc: TokenConfig | undefined;
    try {
      etc = await tokenConfig(appConfig, user, endpoint);
    } catch (error) {
      logger.warn('[hermes] model prices unavailable', getSafeErrorMetadata(error));
    }
    const rate = (tokenType: 'prompt' | 'completion') =>
      deps.getMultiplier({
        model: config.llm.model,
        endpoint,
        tokenType,
        endpointTokenConfig: etc,
      });
    const promptRate = rate('prompt');
    const completionRate = rate('completion');

    const upstreamBody = buildUpstreamBody(body, config, userId, target.provider);
    const sentText =
      JSON.stringify(upstreamBody.messages ?? []) + JSON.stringify(upstreamBody.tools ?? []);
    const estimatedPrompt = tokensOf(sentText);
    const held = Math.ceil(
      estimatedPrompt * promptRate + Number(upstreamBody.max_tokens) * completionRate,
    );
    /* The billing helpers read the user and the config from a request; this call has neither
       a session nor a route config, so it gets a request-shaped carrier of just those two. */
    const billingReq = {
      user: { ...user, id: userId },
      config: appConfig,
    } as unknown as ServerRequest;
    const charge: MediaCharge = { model: config.llm.model, endpoint, context: HERMES_LLM_CONTEXT };
    const hold = await deps.billing.hold(billingReq, charge, held);
    if (hold === 'insufficient') {
      return fail(res, 402, 'insufficient_credit');
    }

    let usage: HermesTokenUsage | null = null;
    let outputText = '';
    const settle = async () => {
      const promptTokens = usage?.promptTokens ?? estimatedPrompt;
      const completionTokens = usage?.completionTokens ?? tokensOf(outputText);
      const credits = Math.ceil(promptTokens * promptRate + completionTokens * completionRate);
      await deps.billing.record(billingReq, charge, credits);
    };

    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), config.llm.timeoutSeconds * 1000);
    res.on('close', () => abort.abort());
    try {
      let upstream: globalThis.Response;
      try {
        upstream = await doFetch(`${target.baseURL.replace(/\/+$/, '')}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...target.headers,
            Authorization: `Bearer ${target.apiKey}`,
          },
          body: JSON.stringify(upstreamBody),
          signal: abort.signal,
        });
      } catch (error) {
        logger.warn('[hermes] model call failed', getSafeErrorMetadata(error));
        return fail(res, 502, 'upstream_failed');
      }
      if (!upstream.ok) {
        /* The provider's text names the host and may echo the prompt; only the status passes. */
        logger.warn(`[hermes] model answered ${upstream.status} for user ${userId}`);
        await upstream.body?.cancel().catch(() => undefined);
        return fail(res, upstream.status === 429 ? 429 : 502, 'upstream_failed');
      }

      if (upstreamBody.stream !== true) {
        const payload = (await upstream.json()) as Record<string, unknown>;
        usage = readUsage(payload);
        outputText = readCompletionText(payload);
        await settle();
        return res.status(200).json(scrub(payload));
      }

      res.status(200);
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('X-Accel-Buffering', 'no');
      const reader = createSseReader();
      const decoder = new TextDecoder();
      const forward = (events: ReturnType<typeof reader.push>) => {
        for (const event of events) {
          if (event.data === '[DONE]') {
            res.write('data: [DONE]\n\n');
            continue;
          }
          let payload: Record<string, unknown> | null = null;
          try {
            payload = JSON.parse(event.data) as Record<string, unknown>;
          } catch {
            continue;
          }
          usage = readUsage(payload) ?? usage;
          outputText += readCompletionText(payload);
          res.write(`data: ${JSON.stringify(scrub(payload))}\n\n`);
        }
      };
      try {
        if (upstream.body) {
          for await (const chunk of upstream.body as unknown as AsyncIterable<Uint8Array>) {
            forward(reader.push(decoder.decode(chunk, { stream: true })));
          }
        }
        forward(reader.end());
      } catch (error) {
        logger.warn('[hermes] model stream ended early', getSafeErrorMetadata(error));
      }
      await settle();
      res.end();
    } finally {
      clearTimeout(timer);
      if (hold) {
        await hold.release();
      }
    }
  }

  return { models, chatCompletions };
}
