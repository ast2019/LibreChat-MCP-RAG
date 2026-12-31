import type { THermesStreamEvent } from 'librechat-data-provider';

/** One server-sent event: its `event:` name (may be empty) and its joined `data:` lines. */
export interface SseEvent {
  event: string;
  data: string;
}

/**
 * Splits an event stream into events as chunks arrive. Comment lines (`: keepalive`) are skipped;
 * an event ends at a blank line.
 */
export function createSseReader(): { push: (chunk: string) => SseEvent[]; end: () => SseEvent[] } {
  let buffer = '';
  let event = '';
  let data: string[] = [];

  const take = (line: string, out: SseEvent[]) => {
    if (line === '') {
      if (data.length > 0 || event) {
        out.push({ event, data: data.join('\n') });
      }
      event = '';
      data = [];
      return;
    }
    if (line.startsWith(':')) {
      return;
    }
    const colon = line.indexOf(':');
    const field = colon < 0 ? line : line.slice(0, colon);
    const value = colon < 0 ? '' : line.slice(colon + 1).replace(/^ /, '');
    if (field === 'event') {
      event = value;
    } else if (field === 'data') {
      data.push(value);
    }
  };

  return {
    push(chunk) {
      buffer += chunk;
      const out: SseEvent[] = [];
      let index: number;
      while ((index = buffer.indexOf('\n')) >= 0) {
        take(buffer.slice(0, index).replace(/\r$/, ''), out);
        buffer = buffer.slice(index + 1);
      }
      return out;
    },
    end() {
      const out: SseEvent[] = [];
      if (buffer) {
        take(buffer.replace(/\r$/, ''), out);
        buffer = '';
      }
      take('', out);
      return out;
    },
  };
}

const parse = (data: string): Record<string, unknown> | null => {
  try {
    const value = JSON.parse(data);
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

/**
 * What the user's page shows of one event of Hermes's Responses stream: answer text, a tool
 * starting, the end, or a failure. Everything else (reasoning, tool output, commentary) is
 * dropped, so tool output and internals never reach the page.
 */
export function toHermesStreamEvent(event: SseEvent): THermesStreamEvent | null {
  const payload = parse(event.data);
  const type = (typeof payload?.type === 'string' ? payload.type : '') || event.event;
  switch (type) {
    case 'response.output_text.delta': {
      const delta = payload?.delta;
      return typeof delta === 'string' && delta !== '' ? { type: 'delta', text: delta } : null;
    }
    case 'response.output_item.added': {
      const item = payload?.item as Record<string, unknown> | undefined;
      if (item?.type === 'function_call' && typeof item.name === 'string') {
        return { type: 'tool', name: item.name.slice(0, 64) };
      }
      return null;
    }
    case 'response.completed':
    case 'response.incomplete':
      return { type: 'done' };
    case 'response.failed':
    case 'response.cancelled':
    case 'error':
      return { type: 'error', code: 'failed' };
    default:
      return null;
  }
}

/** Token counts of an OpenAI-compatible answer or stream chunk, when it carries them. */
export interface HermesTokenUsage {
  promptTokens: number;
  completionTokens: number;
}

const count = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;

/** The `usage` of a Chat Completions answer or chunk, or null when it has none. */
export function readUsage(payload: unknown): HermesTokenUsage | null {
  const usage = (payload as { usage?: Record<string, unknown> } | null)?.usage;
  if (!usage || typeof usage !== 'object') {
    return null;
  }
  const promptTokens = count(usage.prompt_tokens);
  const completionTokens = count(usage.completion_tokens);
  if (promptTokens == null && completionTokens == null) {
    return null;
  }
  return { promptTokens: promptTokens ?? 0, completionTokens: completionTokens ?? 0 };
}

/** The visible text of a Chat Completions chunk or answer, for an estimate without usage. */
export function readCompletionText(payload: unknown): string {
  const choices = (payload as { choices?: Array<Record<string, unknown>> } | null)?.choices;
  if (!Array.isArray(choices)) {
    return '';
  }
  let text = '';
  for (const choice of choices) {
    const part = (choice?.delta ?? choice?.message) as Record<string, unknown> | undefined;
    if (typeof part?.content === 'string') {
      text += part.content;
    }
    if (Array.isArray(part?.tool_calls)) {
      text += JSON.stringify(part.tool_calls);
    }
  }
  return text;
}
