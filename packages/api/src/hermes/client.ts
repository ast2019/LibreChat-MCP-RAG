import http from 'node:http';
import type { THermesState } from 'librechat-data-provider';
import type { Readable } from 'node:stream';
import type { HermesServiceTarget } from './config';

const TIMEOUT_MS = 15_000;
/** Starting an instance waits for Hermes to answer its health check */
const START_TIMEOUT_MS = 150_000;
/** One Hermes turn may run tools for a long time; the stream sends keepalives meanwhile */
const CHAT_TIMEOUT_MS = 30 * 60_000;

/** An instance as the supervisor reports it. */
export interface HermesServiceInstance {
  owner: string;
  state: THermesState;
  reason?: string;
  rss: number;
  cpu: number;
  processes: number;
  disk: number | null;
  startedAt?: number;
  lastActiveAt?: number;
}

export interface HermesServiceStatus {
  load: {
    at: number;
    ram: { percent: number; used: number; total: number } | null;
    cpu: number | null;
    container: { percent: number; used: number; limit: number } | null;
  };
  instances: HermesServiceInstance[];
}

/** What the supervisor needs to start a user's instance. */
export interface HermesStartInput {
  /** The key the instance's Hermes sends with its model calls; the api checks it */
  llmKey: string;
  model: string;
  memoryMb: number;
  cpus: number;
  pids: number;
  diskMb: number;
  serverLimit: number;
  ram: number;
  cpu: number;
  idleMs: number;
}

/** A refusal or failure from the supervisor, or `unavailable` when it did not answer. */
export class HermesServiceError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 503,
  ) {
    super(message);
    this.name = 'HermesServiceError';
  }
}

export interface HermesTransportRequest {
  method: 'GET' | 'POST' | 'DELETE';
  path: string;
  body?: unknown;
  timeoutMs: number;
  signal?: AbortSignal;
}

export interface HermesTransportResponse {
  status: number;
  /** The whole body as JSON; `{}` when it is not JSON */
  json: () => Promise<Record<string, unknown>>;
  /** The body as a stream, for the chat's event stream */
  stream: Readable;
}

/** Sends one request to the supervisor; replaced in tests. */
export type HermesTransport = (request: HermesTransportRequest) => Promise<HermesTransportResponse>;

/** The default transport: HTTP over the supervisor's unix socket, with the bearer token. */
export function createSocketTransport(target: HermesServiceTarget): HermesTransport {
  return (request) =>
    new Promise((resolve, reject) => {
      const payload = request.body === undefined ? undefined : JSON.stringify(request.body);
      const req = http.request({
        socketPath: target.socketPath,
        path: request.path,
        method: request.method,
        headers: {
          Authorization: `Bearer ${target.token}`,
          ...(payload !== undefined && {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(payload),
          }),
        },
        timeout: request.timeoutMs,
        signal: request.signal,
      });
      req.on('timeout', () => req.destroy(new Error('timeout')));
      req.on('error', reject);
      req.on('response', (res) => {
        resolve({
          status: res.statusCode ?? 502,
          stream: res,
          json: async () => {
            const chunks: Buffer[] = [];
            for await (const chunk of res) {
              chunks.push(chunk as Buffer);
            }
            try {
              const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
              return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
            } catch {
              return {};
            }
          },
        });
      });
      req.end(payload);
    });
}

export interface HermesServiceClient {
  status(): Promise<HermesServiceStatus>;
  /** The user's instance, or null when none ran since the supervisor started; `hasData` either way */
  instance(owner: string): Promise<{ instance: HermesServiceInstance | null; hasData: boolean }>;
  /** Starts the instance (or returns the running one) once Hermes answers */
  start(owner: string, input: HermesStartInput): Promise<HermesServiceInstance>;
  /** One message; the answer is Hermes's event stream (OpenAI Responses events) */
  chat(
    owner: string,
    input: { text: string; conversation: string },
    signal?: AbortSignal,
  ): Promise<Readable>;
  stop(owner: string, reason: string): Promise<boolean>;
  /** Stops the instance and erases its home: memory, skills, sessions and files */
  wipe(owner: string): Promise<boolean>;
}

const OWNER = /^[a-f0-9]{24}$/i;

export function createHermesServiceClient(
  target: HermesServiceTarget,
  transport: HermesTransport = createSocketTransport(target),
): HermesServiceClient {
  async function call(request: HermesTransportRequest): Promise<HermesTransportResponse> {
    try {
      return await transport(request);
    } catch (error) {
      if ((error as Error)?.name === 'AbortError') {
        throw error;
      }
      throw new HermesServiceError('unavailable', 'The Hermes service did not answer');
    }
  }

  async function json(request: HermesTransportRequest): Promise<Record<string, unknown>> {
    const response = await call(request);
    const body = await response.json();
    if (response.status >= 400) {
      const code = typeof body.error === 'string' ? body.error : 'unavailable';
      throw new HermesServiceError(code, `Hermes service refused: ${code}`, response.status);
    }
    return body;
  }

  const path = (owner: string, rest = '') => {
    if (!OWNER.test(owner)) {
      throw new HermesServiceError('invalid_owner', 'Not a user id', 400);
    }
    return `/instances/${owner}${rest}`;
  };

  return {
    async status() {
      const body = await json({ method: 'GET', path: '/status', timeoutMs: TIMEOUT_MS });
      return body as unknown as HermesServiceStatus;
    },
    async instance(owner) {
      const body = await json({ method: 'GET', path: path(owner), timeoutMs: TIMEOUT_MS });
      return {
        instance: (body.instance as HermesServiceInstance | null | undefined) ?? null,
        hasData: body.hasData === true,
      };
    },
    async start(owner, input) {
      const body = await json({
        method: 'POST',
        path: path(owner, '/start'),
        body: input,
        timeoutMs: START_TIMEOUT_MS,
      });
      return body.instance as HermesServiceInstance;
    },
    async chat(owner, input, signal) {
      const response = await call({
        method: 'POST',
        path: path(owner, '/chat'),
        body: input,
        timeoutMs: CHAT_TIMEOUT_MS,
        signal,
      });
      if (response.status >= 400) {
        const body = await response.json();
        const code = typeof body.error === 'string' ? body.error : 'unavailable';
        throw new HermesServiceError(code, `Hermes service refused: ${code}`, response.status);
      }
      return response.stream;
    },
    async stop(owner, reason) {
      const body = await json({
        method: 'POST',
        path: path(owner, '/stop'),
        body: { reason },
        timeoutMs: TIMEOUT_MS,
      });
      return body.stopped === true;
    },
    async wipe(owner) {
      const body = await json({ method: 'DELETE', path: path(owner), timeoutMs: 60_000 });
      return body.wiped === true;
    },
  };
}
