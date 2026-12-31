import type { TClipToolsConfig, TClipWizardBuildMode } from 'librechat-data-provider';
import type { ClipEngine, ClipRequest } from './scene';
import { effectsAvailable } from './config';

/**
 * The one place that tells the two clip engines apart. Each is separate from the other:
 * - storyboard («استوریبورد», worker `remotion`): `clipTools.remotion`, `scene.ts`, `images.ts`,
 *   `stock.ts`, `narration.ts`.
 * - effects («افکت‌دار», worker `hyperframes`): `clipTools.hyperframes`, `effects/*`,
 *   `wizard/planner.ts`.
 * The wizard picks an engine through `resolveBuildEngine`, a job is told apart by `engineOf`, and
 * neither falls back to the other: a switched-off engine is refused, never swapped.
 * Engine names stay internal; users only see the two mode names.
 */

/** The mode a request asks for. An absent, unknown or removed value (`quick`) is `storyboard`. */
export const buildModeOf = (mode: unknown): TClipWizardBuildMode =>
  mode === 'effects' ? 'effects' : 'storyboard';

/** The engine a mode runs on. */
export const engineForMode = (mode: TClipWizardBuildMode): ClipEngine =>
  mode === 'effects' ? 'hyperframes' : 'remotion';

/**
 * Picks the engine for a requested mode. `effects` needs its own switch, a template and its
 * worker; when any is missing the answer is a refusal (`unavailable`), not the storyboard engine.
 * The storyboard engine is never gated here: its own checks (`renderAvailable`) stay where they were.
 */
export function resolveBuildEngine(
  requested: unknown,
  config: Pick<TClipToolsConfig, 'hyperframes'>,
  env: Record<string, string | undefined> = process.env,
): { ok: true; mode: TClipWizardBuildMode; engine: ClipEngine } | { ok: false } {
  const mode = buildModeOf(requested);
  if (mode === 'effects' && !effectsAvailable(config, env)) {
    return { ok: false };
  }
  return { ok: true, mode, engine: engineForMode(mode) };
}

/** The engine a job renders on; jobs stored before the effects mode have none and are storyboard jobs. */
export const engineOf = (payload: { request: ClipRequest } | undefined): ClipEngine =>
  payload?.request.engine === 'hyperframes' ? 'hyperframes' : 'remotion';

/**
 * Failures that are the service's fault, not the user's: an effects job refunds what it charged
 * for them (decision 19 keeps its price equal to a storyboard clip, and a failed render is not
 * a delivered one). Storyboard jobs keep their existing rule (only provider failures refund).
 */
const EFFECTS_REFUNDABLE: ReadonlySet<string> = new Set([
  'narration_failed',
  'image_failed',
  'render_failed',
  'worker_lost',
  'unavailable',
  'timeout',
]);
const STORYBOARD_REFUNDABLE: ReadonlySet<string> = new Set(['narration_failed', 'image_failed']);

/** Whether a failed job gives back what it charged, by the rule of its own engine. */
export const refundableFailure = (engine: ClipEngine, code: string): boolean =>
  (engine === 'hyperframes' ? EFFECTS_REFUNDABLE : STORYBOARD_REFUNDABLE).has(code);
