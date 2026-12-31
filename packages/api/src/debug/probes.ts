import { maskShareLogText } from './redact';

type Env = Readonly<Record<string, string | undefined>>;

/** What one dependency check found. Never holds a key, a token or a full URL. */
export interface ProbeResult {
  id: string;
  configured: boolean;
  /** null when it is not configured, so nothing was checked */
  ok: boolean | null;
  ms?: number;
  status?: number;
  /** Short, redacted */
  error?: string;
  /** Host name only */
  urlHost?: string;
  checkedAt: string;
  details?: Record<string, unknown>;
  hints: string[];
}

export interface ProbeRun {
  checkedAt: string;
  /** Served from the short cache rather than checked for this read */
  cached: boolean;
  probes: Record<string, ProbeResult>;
}

/** A browser service status, as the browser client reads it. */
export interface BrowserStatusLike {
  load: {
    ram: { percent: number } | null;
    cpu: number | null;
    container?: { percent: number } | null;
  };
  sessions: unknown[];
}

export interface DebugProbeDeps {
  env?: Env;
  fetchImpl?: typeof fetch;
  /** Each check's own limit; checks run in parallel */
  timeoutMs?: () => number;
  /** How long results are reused */
  cacheMs?: () => number;
  /** `db.admin().ping()` on the app's connection */
  pingMongo?: () => Promise<unknown>;
  /** The browser client's `status()`; null when the browser is off */
  browserStatus?: (() => Promise<BrowserStatusLike>) | null;
  /** `serviceStatus.ollamaUrl` from the config */
  ollamaUrl?: () => string | undefined;
  /** `debug.requiredLocalModels` from the config */
  requiredLocalModels?: () => string[];
  now?: () => number;
}

const ERROR_CHARS = 200;

export function hostOf(url: string | undefined): string | undefined {
  if (!url) {
    return undefined;
  }
  try {
    return new URL(url).hostname;
  } catch {
    return undefined;
  }
}

const trimSlash = (url: string) => url.replace(/\/+$/, '');

function errorText(error: unknown): string {
  const err = error as { name?: string; message?: string; cause?: { code?: string } };
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
    return 'timeout';
  }
  const code = err?.cause?.code;
  const message = `${code ? `${code}: ` : ''}${err?.message ?? String(error)}`;
  return maskShareLogText(message, ERROR_CHARS);
}

/** Rejects with a `TimeoutError` once `ms` passes, whatever the work does. */
export function withDebugTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error(`timed out after ${ms} ms`);
      error.name = 'TimeoutError';
      reject(error);
    }, ms);
    timer.unref?.();
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

/** Whether a configured model name is installed (`name` or `name:tag`). */
export function hasModel(installed: string[], wanted: string): boolean {
  const base = wanted.includes(':') ? wanted : `${wanted}:latest`;
  return installed.some(
    (name) => name === wanted || name === base || name.split(':')[0] === wanted,
  );
}

const GB = 1024 ** 3;
const gb = (bytes: unknown) =>
  typeof bytes === 'number' && Number.isFinite(bytes) ? Math.round((bytes / GB) * 10) / 10 : null;

export interface DebugProbes {
  run(options?: { force?: boolean }): Promise<ProbeRun>;
}

/**
 * Health, latency and last error of every service the api depends on. All checks run in
 * parallel, each within its own short limit, so one service that hangs costs its limit and
 * not the sum; the result is reused for a few seconds.
 */
export function createDebugProbes(deps: DebugProbeDeps = {}): DebugProbes {
  const env = deps.env ?? process.env;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const now = deps.now ?? Date.now;
  const timeoutMs = () => deps.timeoutMs?.() ?? 3_000;
  const cacheMs = () => deps.cacheMs?.() ?? 20_000;
  let cached: { at: number; run: ProbeRun } | null = null;
  let inFlight: Promise<ProbeRun> | null = null;

  async function timedFetch(url: string, init: RequestInit = {}) {
    const started = now();
    const response = await withDebugTimeout(
      fetchImpl(url, { ...init, signal: AbortSignal.timeout(timeoutMs()) }),
      timeoutMs() + 250,
    );
    return { response, ms: now() - started };
  }

  async function readJson(response: Response): Promise<Record<string, unknown>> {
    try {
      const body = (await withDebugTimeout(response.json(), timeoutMs())) as unknown;
      return body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }

  const base = (id: string, configured: boolean, url?: string): ProbeResult => ({
    id,
    configured,
    ok: configured ? false : null,
    ...(hostOf(url) && { urlHost: hostOf(url) }),
    checkedAt: new Date(now()).toISOString(),
    hints: [],
  });

  /** A plain `GET <url>` health check: 2xx is healthy. */
  async function httpHealth(
    id: string,
    url: string | undefined,
    path: string,
    hintsDown: string[],
    unconfigured: string,
  ): Promise<ProbeResult> {
    if (!url || !/^https?:\/\//.test(url)) {
      const result = base(id, false);
      result.hints.push(unconfigured);
      return result;
    }
    const result = base(id, true, url);
    try {
      const { response, ms } = await timedFetch(`${trimSlash(url)}${path}`);
      result.ms = Math.round(ms);
      result.status = response.status;
      result.ok = response.ok;
      if (!response.ok) {
        result.error = `HTTP ${response.status}`;
        result.hints.push(...hintsDown);
      }
    } catch (error) {
      result.error = errorText(error);
      result.hints.push(...hintsDown);
    }
    return result;
  }

  async function mongo(): Promise<ProbeResult> {
    const result = base('mongo', true);
    if (!deps.pingMongo) {
      result.ok = null;
      result.configured = false;
      return result;
    }
    const started = now();
    try {
      await withDebugTimeout(deps.pingMongo(), timeoutMs());
      result.ok = true;
      result.ms = Math.round(now() - started);
      if (result.ms > 500) {
        result.hints.push(
          'Mongo answers slowly: check the mongodb container CPU, memory and disk.',
        );
      }
    } catch (error) {
      result.error = errorText(error);
      result.hints.push(
        'Mongo does not answer: nothing that stores data works (sign-in, chats, this debug store). Check the mongodb container first.',
      );
    }
    return result;
  }

  async function ollama(): Promise<ProbeResult> {
    const url = deps.ollamaUrl?.() ?? env.OLLAMA_BASE_URL;
    if (!url) {
      const result = base('ollama', false);
      result.hints.push('serviceStatus.ollamaUrl is not set: the local models are not checked.');
      return result;
    }
    const root = trimSlash(url).replace(/\/v1$/, '');
    const result = base('ollama', true, root);
    const started = now();
    const [tags, ps] = await Promise.allSettled([
      timedFetch(`${root}/api/tags`).then(async ({ response }) => {
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
        return readJson(response);
      }),
      timedFetch(`${root}/api/ps`).then(async ({ response }) => {
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
        return readJson(response);
      }),
    ]);
    result.ms = Math.round(now() - started);
    if (tags.status === 'rejected') {
      result.error = errorText(tags.reason);
      result.hints.push(
        'Ollama does not answer: the «داخلی» and private models fail. Check the ollama container (it may still be loading a model after a restart).',
      );
      return result;
    }
    const rows = (value: Record<string, unknown>) =>
      (Array.isArray(value.models) ? value.models : []) as Array<Record<string, unknown>>;
    const installed = rows(tags.value).map((row) => {
      const details = (row.details ?? {}) as Record<string, unknown>;
      return {
        name: String(row.name ?? row.model ?? ''),
        sizeGb: gb(row.size),
        parameterSize: typeof details.parameter_size === 'string' ? details.parameter_size : null,
        quantization:
          typeof details.quantization_level === 'string' ? details.quantization_level : null,
      };
    });
    const loaded =
      ps.status === 'fulfilled'
        ? rows(ps.value).map((row) => ({
            name: String(row.name ?? row.model ?? ''),
            ramGb: gb(row.size),
            vramGb: gb(row.size_vram),
            expiresAt: typeof row.expires_at === 'string' ? row.expires_at : null,
          }))
        : null;
    const names = installed.map((model) => model.name);
    const required = (deps.requiredLocalModels?.() ?? ['hivegpt-local', 'hivegpt-uncensored']).map(
      (name) => ({ name, installed: hasModel(names, name) }),
    );
    result.ok = true;
    result.details = {
      installed,
      loaded,
      loadedKnown: loaded != null,
      required,
      loadedRamGb: loaded?.reduce((sum, model) => sum + (model.ramGb ?? 0), 0) ?? null,
    };
    const missing = required.filter((model) => !model.installed).map((model) => model.name);
    if (installed.length === 0) {
      result.ok = false;
      result.error = 'no_models';
      result.hints.push('Ollama has no models: the ollama-models init step did not pull them.');
    }
    if (missing.length) {
      result.ok = false;
      result.error = result.error ?? 'missing_models';
      result.hints.push(
        `Missing local models: ${missing.join(', ')}. The specs that use them fail. Re-run the model pull (ollama-models) or check the Modelfile names.`,
      );
    }
    if (loaded && loaded.length === 0 && installed.length > 0) {
      result.hints.push(
        'No model is loaded in memory now: the first local request after this waits for the load (tens of seconds).',
      );
    }
    return result;
  }

  async function openRouter(): Promise<ProbeResult> {
    const key = env.OPENROUTER_KEY?.trim();
    if (!key) {
      const result = base('openrouter', false);
      result.hints.push('OPENROUTER_KEY is not set: every hosted model fails.');
      return result;
    }
    const result = base('openrouter', true, 'https://openrouter.ai');
    try {
      const { response, ms } = await timedFetch('https://openrouter.ai/api/v1/key', {
        headers: { Authorization: `Bearer ${key}` },
      });
      result.ms = Math.round(ms);
      result.status = response.status;
      if (response.status === 401 || response.status === 403) {
        result.error = 'key_rejected';
        result.details = { keyStatus: 'rejected' };
        result.hints.push(
          'OpenRouter rejects OPENROUTER_KEY (revoked or wrong): every hosted model fails. Put a valid key in Coolify and redeploy.',
        );
        return result;
      }
      if (!response.ok) {
        result.error = `HTTP ${response.status}`;
        result.hints.push('OpenRouter answered with an error; see its status page.');
        return result;
      }
      const body = await readJson(response);
      const data = (body.data ?? {}) as Record<string, unknown>;
      const number = (value: unknown) =>
        typeof value === 'number' && Number.isFinite(value) ? value : null;
      const remaining = number(data.limit_remaining);
      result.ok = true;
      result.details = {
        keyStatus: 'valid',
        limit: number(data.limit),
        usage: number(data.usage),
        limitRemaining: remaining,
        isFreeTier: data.is_free_tier === true,
      };
      if (remaining != null && remaining <= 1) {
        result.ok = false;
        result.error = 'limit_exhausted';
        result.hints.push(
          'The OpenRouter key has used up its spending limit: hosted models answer 402. Raise the limit or top up.',
        );
      }
    } catch (error) {
      result.error = errorText(error);
      result.hints.push(
        'OpenRouter is not reachable from the api container (network, DNS or an outage).',
      );
    }
    return result;
  }

  async function browser(): Promise<ProbeResult> {
    if (!deps.browserStatus) {
      return httpHealth(
        'browser',
        env.BROWSER_SERVICE_URL,
        '/health',
        ['The browser service does not answer: the agent browser tool fails.'],
        'BROWSER_SERVICE_URL is not set: the agent browser is off.',
      );
    }
    const result = base('browser', true, env.BROWSER_SERVICE_URL);
    const started = now();
    try {
      const status = await withDebugTimeout(deps.browserStatus(), timeoutMs());
      result.ok = true;
      result.ms = Math.round(now() - started);
      result.details = {
        openSessions: status.sessions.length,
        ramPercent: status.load.ram?.percent ?? null,
        cpuPercent: status.load.cpu,
        containerPercent: status.load.container?.percent ?? null,
      };
      if ((status.load.ram?.percent ?? 0) > 90 || (status.load.container?.percent ?? 0) > 90) {
        result.hints.push('The browser host is almost out of memory: new sessions are refused.');
      }
    } catch (error) {
      result.error = errorText(error);
      result.hints.push('The browser service does not answer: the agent browser tool fails.');
    }
    return result;
  }

  function webSearch(): ProbeResult {
    const providers = {
      searxng: Boolean(env.SEARXNG_INSTANCE_URL),
      serper: Boolean(env.SERPER_API_KEY),
      serpapi: Boolean(env.SERPAPI_API_KEY),
      tavily: Boolean(env.TAVILY_API_KEY),
      keenable: Boolean(env.KEENABLE_API_KEY),
      jinaReranker: Boolean(env.JINA_API_KEY),
      cohereReranker: Boolean(env.COHERE_API_KEY),
    };
    const result = base('web_search', Object.values(providers).some(Boolean));
    result.ok = result.configured ? true : null;
    result.details = { providers };
    if (!providers.searxng && !providers.serper && !providers.serpapi && !providers.tavily) {
      result.ok = result.configured ? false : null;
      result.hints.push('No search provider is configured: web search fails.');
    }
    if (!providers.jinaReranker && !providers.cohereReranker) {
      result.hints.push(
        'No reranker key (JINA_API_KEY or COHERE_API_KEY): results are not reranked.',
      );
    }
    return result;
  }

  function payments(): ProbeResult {
    const gateways = {
      zarinpal: Boolean(env.ZARINPAL_MERCHANT_ID),
      idpay: Boolean(env.IDPAY_API_KEY),
    };
    const result = base('payments', gateways.zarinpal || gateways.idpay);
    result.ok = result.configured ? true : null;
    result.details = { gateways };
    if (!result.configured) {
      result.hints.push('No payment gateway is configured: buying credit is off.');
    }
    return result;
  }

  async function check(): Promise<ProbeRun> {
    const voicesUrl = env.VOICES_SERVICE_URL;
    const tasks: Array<[string, () => Promise<ProbeResult>]> = [
      ['mongo', mongo],
      [
        'meilisearch',
        () =>
          httpHealth(
            'meilisearch',
            /^(true|1)$/i.test(env.SEARCH ?? '') ? env.MEILI_HOST : undefined,
            '/health',
            ['Meilisearch does not answer: searching conversations fails; chats still work.'],
            'SEARCH is off or MEILI_HOST is not set: conversation search is off.',
          ),
      ],
      [
        'rag_api',
        () =>
          httpHealth(
            'rag_api',
            env.RAG_API_URL,
            '/health',
            [
              'rag_api does not answer: file search and uploads for «جستجو در فایل» fail. If rag_api is up, check vectordb (Postgres) and the embeddings key.',
            ],
            'RAG_API_URL is not set: file search is off.',
          ),
      ],
      ['ollama', ollama],
      [
        'searxng',
        () =>
          httpHealth(
            'searxng',
            env.SEARXNG_INSTANCE_URL,
            '/healthz',
            ['SearXNG does not answer: web search falls back to the paid providers, or fails.'],
            'SEARXNG_INSTANCE_URL is not set.',
          ),
      ],
      [
        'voices',
        () =>
          httpHealth(
            'voices',
            voicesUrl,
            '/health',
            [
              'The voices service does not answer: studio voice builds (route B) and their speech fail.',
            ],
            'VOICES_SERVICE_URL is not set: studio voices route B is off.',
          ),
      ],
      [
        'piper',
        async () => {
          const result = await httpHealth(
            'piper',
            voicesUrl ? (env.PIPER_SERVICE_URL ?? 'http://piper:3500') : undefined,
            '/health',
            [
              'piper does not answer from the api. The voices service calls piper itself, so this can be a network split only: check voices first.',
            ],
            'Studio voices are off, so piper is not checked.',
          );
          return result;
        },
      ],
      ['browser', browser],
      [
        'code_bridge',
        () =>
          httpHealth(
            'code_bridge',
            env.LIBRECHAT_CODE_BRIDGE_BASEURL,
            '/health',
            ['The code bridge does not answer: running code and attached workers fail.'],
            'LIBRECHAT_CODE_BRIDGE_BASEURL is not set: the code tools are off.',
          ),
      ],
      [
        'site_mcp',
        () =>
          httpHealth(
            'site_mcp',
            env.SITE_MCP_URL ?? (env.SITE_MCP_TOKEN ? 'http://sitemcp:3200' : undefined),
            '/health',
            ['sitemcp does not answer: the WordPress, cPanel and NewsWatch MCP servers fail.'],
            'SITE_MCP_TOKEN is not set: the site MCP servers are off.',
          ),
      ],
      ['openrouter', openRouter],
      ['web_search', async () => webSearch()],
      ['payments', async () => payments()],
    ];
    const settled = await Promise.all(
      tasks.map(async ([id, task]) => {
        try {
          return await withDebugTimeout(task(), timeoutMs() * 2 + 500);
        } catch (error) {
          const result = base(id, true);
          result.error = errorText(error);
          return result;
        }
      }),
    );
    const probes: Record<string, ProbeResult> = {};
    for (const result of settled) {
      probes[result.id] = result;
    }
    return { checkedAt: new Date(now()).toISOString(), cached: false, probes };
  }

  return {
    async run({ force = false } = {}) {
      if (!force && cached && now() - cached.at < cacheMs()) {
        return { ...cached.run, cached: true };
      }
      if (!inFlight) {
        inFlight = check()
          .then((run) => {
            cached = { at: now(), run };
            return run;
          })
          .finally(() => {
            inFlight = null;
          });
      }
      return inFlight;
    },
  };
}
