import {
  DEBUG_LOG_LEVELS,
  DEBUG_MODE_MAX_MINUTES,
  DEBUG_MODE_DEFAULT_MINUTES,
} from 'librechat-data-provider';
import type { TDebugLogLevel, TDebugModeState } from 'librechat-data-provider';

/** What the store keeps while debug mode is on; absent once it is off. */
export interface StoredDebugMode {
  /** Epoch ms it turns itself off; null keeps it on until an admin turns it off */
  enabledUntil: number | null;
  enabledBy: string;
  level: TDebugLogLevel;
  /** Epoch ms it was turned on */
  enabledAt?: number;
}

/**
 * Where the switch lives. The api wires it to the `DebugSetting` collection, so the switch
 * survives restarts and redeploys and every replica reads the same one.
 */
export interface DebugModeStore {
  get(): Promise<StoredDebugMode | undefined>;
  /** `ttlMs` null: no expiry of its own */
  set(value: StoredDebugMode, ttlMs: number | null): Promise<void>;
  delete(): Promise<void>;
}

export interface DebugMode {
  /** The switch, read at most once every few seconds per process */
  getState(): Promise<TDebugModeState>;
  /** Whether debug mode is on, from the last read; for log paths that cannot wait */
  isActiveNow(): boolean;
  /** The level the last read found, for log paths that cannot wait */
  levelNow(): TDebugLogLevel;
  /** Whether the switch has been read at least once since the process started */
  isKnown(): boolean;
  /**
   * Turns it on. `minutes` omitted, null or 0 keeps it on until {@link DebugMode.disable};
   * any other value is clamped to 1..{@link DEBUG_MODE_MAX_MINUTES}.
   */
  enable(input: {
    minutes?: number | null;
    level?: TDebugLogLevel;
    by: string;
  }): Promise<TDebugModeState>;
  disable(): Promise<TDebugModeState>;
  /** Called with each new state, so the log level can follow the switch */
  onChange(listener: (state: TDebugModeState) => void): void;
}

const REFRESH_MS = 5_000;

export const clampDebugMinutes = (minutes: unknown): number => {
  const value = typeof minutes === 'number' && Number.isFinite(minutes) ? minutes : NaN;
  if (Number.isNaN(value)) {
    return DEBUG_MODE_DEFAULT_MINUTES;
  }
  return Math.min(Math.max(1, Math.round(value)), DEBUG_MODE_MAX_MINUTES);
};

/** Whether `minutes` asks for a timed window rather than "until turned off". */
export const isTimedDebugWindow = (minutes: unknown): minutes is number =>
  typeof minutes === 'number' && Number.isFinite(minutes) && minutes > 0;

export const isDebugLogLevel = (level: unknown): level is TDebugLogLevel =>
  typeof level === 'string' && (DEBUG_LOG_LEVELS as readonly string[]).includes(level);

const OFF: TDebugModeState = {
  enabled: false,
  enabledUntil: null,
  enabledAt: null,
  enabledBy: null,
  level: 'warn',
};

export function createDebugMode({
  store,
  now = Date.now,
}: {
  store: DebugModeStore;
  now?: () => number;
}): DebugMode {
  let state: TDebugModeState = OFF;
  let readAt = -Infinity;
  let reading: Promise<TDebugModeState> | null = null;
  const listeners: Array<(state: TDebugModeState) => void> = [];

  const toState = (stored: StoredDebugMode | undefined): TDebugModeState =>
    stored && (stored.enabledUntil == null || stored.enabledUntil > now())
      ? {
          enabled: true,
          enabledUntil:
            stored.enabledUntil == null ? null : new Date(stored.enabledUntil).toISOString(),
          enabledAt: stored.enabledAt != null ? new Date(stored.enabledAt).toISOString() : null,
          enabledBy: stored.enabledBy,
          level: isDebugLogLevel(stored.level) ? stored.level : 'debug',
        }
      : OFF;

  const apply = (next: TDebugModeState) => {
    const changed =
      next.enabled !== state.enabled ||
      next.enabledUntil !== state.enabledUntil ||
      next.level !== state.level;
    state = next;
    readAt = now();
    if (changed) {
      for (const listener of listeners) {
        listener(next);
      }
    }
    return next;
  };

  /** A timed window can run out between reads; the cached state must not outlive it. */
  const expired = () =>
    state.enabled && state.enabledUntil != null && Date.parse(state.enabledUntil) <= now();

  async function getState() {
    if (now() - readAt < REFRESH_MS && !expired()) {
      return state;
    }
    if (!reading) {
      reading = store
        .get()
        .then((stored) => apply(toState(stored)))
        /* A failed read (the database is down) keeps the last state rather than switching off */
        .catch(() => apply(expired() ? OFF : state))
        .finally(() => {
          reading = null;
        });
    }
    return reading;
  }

  return {
    getState,
    isActiveNow: () => state.enabled && !expired(),
    levelNow: () => state.level,
    isKnown: () => readAt > -Infinity,
    async enable({ minutes, level, by }) {
      const span = isTimedDebugWindow(minutes) ? clampDebugMinutes(minutes) * 60_000 : null;
      const at = now();
      const stored: StoredDebugMode = {
        enabledUntil: span == null ? null : at + span,
        enabledAt: at,
        enabledBy: by,
        level: isDebugLogLevel(level) ? level : 'debug',
      };
      await store.set(stored, span);
      return apply(toState(stored));
    },
    async disable() {
      await store.delete();
      return apply(OFF);
    },
    onChange(listener) {
      listeners.push(listener);
    },
  };
}
