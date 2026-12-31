import { apiBaseUrl } from 'librechat-data-provider';
import type { THermesRefusal, THermesStreamEvent } from 'librechat-data-provider';

/** A refusal before the stream opened (status and code), or a stream that broke. */
export class HermesChatError extends Error {
  constructor(readonly code: THermesRefusal | 'failed' | 'invalid_message') {
    super(code);
    this.name = 'HermesChatError';
  }
}

/**
 * Sends one message to the user's Hermes and calls `onEvent` for each event of its answer
 * (`POST /api/hermes/chat`, an event stream). Resolves when the answer ends; throws
 * {@link HermesChatError} for a refusal. `signal` stops reading (the server then stops too).
 */
export async function sendHermesMessage(
  text: string,
  token: string | undefined,
  onEvent: (event: THermesStreamEvent) => void,
  signal?: AbortSignal,
  doFetch: typeof fetch = fetch,
): Promise<void> {
  const response = await doFetch(`${apiBaseUrl()}/api/hermes/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ text }),
    signal,
  });
  if (!response.ok || !response.body) {
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    throw new HermesChatError((body.error as THermesRefusal | undefined) ?? 'unavailable');
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) {
      break;
    }
    buffer += decoder.decode(value, { stream: true });
    let index: number;
    while ((index = buffer.indexOf('\n\n')) >= 0) {
      const block = buffer.slice(0, index);
      buffer = buffer.slice(index + 2);
      const data = block
        .split('\n')
        .filter((line) => line.startsWith('data:'))
        .map((line) => line.slice(5).trim())
        .join('');
      if (!data) {
        continue;
      }
      try {
        onEvent(JSON.parse(data) as THermesStreamEvent);
      } catch {
        /* A malformed event is skipped. */
      }
    }
  }
}
