import { logger } from '@librechat/data-schemas';
import type { ClipEventName } from '../diagnostics';
import { getSafeErrorMetadata } from '~/utils/errors';
import { recordClipEvent } from '../diagnostics';

type Field = string | number | boolean | undefined;

const line = (step: string, state: string, fields: Record<string, Field>): string =>
  `[clip] wizard.${step} ${state}${Object.entries(fields)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => ` ${key}=${value}`)
    .join('')}`;

/**
 * Wizard step logging for the debug share: ids, mode, scene count, model spec id and a stable
 * code only. Never pass the topic, narration, prompts or provider payloads; `error` goes through
 * getSafeErrorMetadata.
 */
export function logWizardStep(
  step: string,
  state: 'start' | 'ok' | 'failed',
  fields: Record<string, Field> = {},
  error?: unknown,
  event?: ClipEventName,
): void {
  if (state === 'failed') {
    logger.warn(
      line(step, state, fields),
      error === undefined ? undefined : getSafeErrorMetadata(error),
    );
  } else {
    logger.info(line(step, state, fields));
  }
  if (event) {
    const { code, ...rest } = fields;
    recordClipEvent({
      event,
      level: state === 'failed' ? 'warn' : 'info',
      step,
      state,
      ...(code !== undefined ? { code: String(code) } : {}),
      ...Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)),
    });
  }
}
