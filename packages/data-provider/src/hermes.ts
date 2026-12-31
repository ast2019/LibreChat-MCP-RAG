import { z } from 'zod';

/**
 * `hermes` in librechat.yaml: a personal Hermes Agent per user (experimental). Each enabled user
 * gets their own instance in the `hermes` supervisor service; who may have one is set per user
 * (and optionally per pack) in the admin panel, admins always. Off unless the yaml turns it on.
 */
export const hermesConfigSchema = z.object({
  /** Off hides Hermes everywhere, even when the supervisor is running */
  enabled: z.boolean().default(false),
  /** Instances running at once on the whole server */
  maxInstances: z.number().int().min(1).max(50).default(6),
  /** Minutes without a message before an instance is stopped; its memory stays on disk */
  idleMinutes: z.number().min(1).max(240).default(15),
  /** Limits of one instance, enforced by the supervisor */
  instance: z
    .object({
      /** Resident memory of all the instance's processes, in MB; above it they are killed */
      memoryMb: z.number().int().min(256).max(16_384).default(1536),
      /** CPU cores the instance may use on average; above it its processes are paused */
      cpus: z.number().min(0.25).max(8).default(1),
      /** Processes and threads the instance's user may run */
      pids: z.number().int().min(32).max(4096).default(256),
      /** Disk the instance's home may use, in MB; above it the instance is stopped */
      diskMb: z.number().int().min(64).max(65_536).default(2048),
    })
    .default({}),
  /** New instances are refused at or above these percentages */
  capacity: z
    .object({
      /** Memory in use, on the host and in the supervisor container */
      ram: z.number().min(10).max(100).default(85),
      /** CPU in use on the host, averaged over the last minute */
      cpu: z.number().min(10).max(100).default(90),
    })
    .default({}),
  /** The model every Hermes call is sent to; Hermes cannot pick another */
  llm: z
    .object({
      /** A custom endpoint of `endpoints.custom` whose key and prices are used */
      endpoint: z.string().min(1).default('OpenRouter'),
      model: z.string().min(1).default('~google/gemini-flash-latest'),
      /** Output tokens one call may ask for at most */
      maxOutputTokens: z.number().int().min(256).max(64_000).default(8192),
      /** Model calls one user's Hermes may make per minute */
      callsPerMinute: z.number().int().min(1).max(600).default(30),
      /** Seconds one model call may take */
      timeoutSeconds: z.number().int().min(10).max(900).default(300),
    })
    .default({}),
});

export type THermesConfig = z.infer<typeof hermesConfigSchema>;

/** What the composer and the sidebar need: on, with the supervisor set up. */
export type THermesStartupConfig = { enabled: boolean };

/** An instance as its owner sees it. */
export const HERMES_STATES = [
  /** Never started, or stopped by an admin */
  'stopped',
  'starting',
  'ready',
  /** Stopped after being idle; memory and skills are kept */
  'sleeping',
  'error',
] as const;

export type THermesState = (typeof HERMES_STATES)[number];

/** Why an instance did not start or a message was not answered. */
export const HERMES_REFUSALS = [
  /** RAM or CPU of the server is at the configured threshold */
  'capacity',
  /** `maxInstances` are already running */
  'server_full',
  'not_allowed',
  'disk_full',
  'start_failed',
  'busy',
  'insufficient_credit',
  'unavailable',
] as const;

export type THermesRefusal = (typeof HERMES_REFUSALS)[number];

/** Why the last run of an instance ended, when it did not end normally. */
export type THermesStopReason =
  | 'idle'
  | 'admin'
  | 'user'
  | 'memory'
  | 'disk'
  | 'crashed'
  | 'shutdown';

export type THermesStatus = {
  state: THermesState;
  /** Set with `error`, and after an abnormal stop */
  reason?: THermesStopReason | THermesRefusal;
  /** Whether memory and skills are stored for this user */
  hasData: boolean;
  idleMinutes: number;
};

/** One server-sent event of `POST /api/hermes/chat`. */
export type THermesStreamEvent =
  | { type: 'delta'; text: string }
  | { type: 'tool'; name: string }
  | { type: 'done' }
  | { type: 'error'; code: THermesRefusal | 'failed' };

export type TAdminHermesInstance = {
  user: { id: string; name?: string; email?: string };
  state: THermesState;
  reason?: string;
  /** Resident memory of all the instance's processes, in bytes */
  rss: number;
  /** Share of one core, in percent, over the last few seconds */
  cpu: number;
  processes: number;
  /** Bytes in the instance's home, as of the last check */
  disk: number | null;
  startedAt?: number;
  lastActiveAt?: number;
};

export type TAdminHermesStatus = {
  enabled: boolean;
  reachable: boolean;
  ram: { total: number; used: number; percent: number } | null;
  cpu: number | null;
  container: { used: number; limit: number; percent: number } | null;
  limits: Pick<THermesConfig, 'maxInstances' | 'idleMinutes' | 'instance' | 'capacity'>;
  instances: TAdminHermesInstance[];
  checkedAt: number;
};
