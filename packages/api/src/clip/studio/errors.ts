/** Stable failure codes of the two voice routes; provider text is never kept. */
export const STUDIO_PROVIDER_CODES = [
  'unconfigured',
  'rejected',
  'not_found',
  'quota',
  'timeout',
  'unavailable',
  'bad_response',
  /** The voices service lost the speaker reference (it keeps them in memory) */
  'reference_missing',
  /** The voices service has no base voice for the language */
  'unsupported_lang',
] as const;
export type StudioProviderCode = (typeof STUDIO_PROVIDER_CODES)[number];

export class StudioProviderError extends Error {
  readonly code: StudioProviderCode;
  /** HTTP status of the provider's answer; only for the log, never stored or shown */
  readonly status?: number;
  /** The provider's own short error code (e.g. `bad_audio`); only for the log */
  readonly detail?: string;
  constructor(code: StudioProviderCode, meta: { status?: number; detail?: string } = {}) {
    super(`studio provider: ${code}`);
    this.name = 'StudioProviderError';
    this.code = code;
    this.status = meta.status;
    this.detail = meta.detail;
  }
}

export const isStudioProviderError = (error: unknown): error is StudioProviderError =>
  error instanceof StudioProviderError;

/** The code a failure is recorded under; anything unknown is `unavailable`. */
export const providerCodeOf = (error: unknown): StudioProviderCode =>
  isStudioProviderError(error) ? error.code : 'unavailable';

/** Log fields for a failure: the status and the service's short code, nothing else of its body. */
export const providerLogMetaOf = (error: unknown): string => {
  if (!isStudioProviderError(error)) {
    return '';
  }
  const status = error.status ? ` status=${error.status}` : '';
  const detail = error.detail ? ` detail=${error.detail}` : '';
  return `${status}${detail}`;
};

const DETAIL = /^[a-z][a-z0-9_]{0,39}$/;

/** `error.code` of a `{error:{code}}` body when it is a short snake_case word; else undefined. */
async function safeDetail(response: Response): Promise<string | undefined> {
  try {
    const body = (await response.clone().json()) as { error?: { code?: unknown } } | null;
    const code = body?.error?.code;
    return typeof code === 'string' && DETAIL.test(code) ? code : undefined;
  } catch {
    return undefined;
  }
}

export type StudioFetch = (url: string, init?: RequestInit) => Promise<Response>;

export function statusToCode(status: number): StudioProviderCode {
  if (status === 401 || status === 403) {
    return 'rejected';
  }
  if (status === 404) {
    return 'not_found';
  }
  if (status === 402 || status === 429) {
    return 'quota';
  }
  if (status === 408 || status === 504) {
    return 'timeout';
  }
  return status >= 400 && status < 500 ? 'rejected' : 'unavailable';
}

/** Runs one request with a deadline; network errors and timeouts become coded failures. */
export async function call(
  fetchImpl: StudioFetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
  /** Names a failed response by its body, when the status alone is too coarse */
  refine?: (response: Response) => Promise<StudioProviderCode | undefined>,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, { ...init, signal: controller.signal });
    if (!response.ok) {
      const detail = await safeDetail(response);
      const refined = refine ? await refine(response).catch(() => undefined) : undefined;
      throw new StudioProviderError(refined ?? statusToCode(response.status), {
        status: response.status,
        detail,
      });
    }
    return response;
  } catch (error) {
    if (isStudioProviderError(error)) {
      throw error;
    }
    throw new StudioProviderError(controller.signal.aborted ? 'timeout' : 'unavailable');
  } finally {
    clearTimeout(timer);
  }
}
