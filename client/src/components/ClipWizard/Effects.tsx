import { useState } from 'react';
import { useAtom, useSetAtom } from 'jotai';
import { Button, Spinner } from '@librechat/client';
import type { TClipWizardConfigResponse, TClipWizardErrorCode } from 'librechat-data-provider';
import type { ClipWizardStoryboardState } from '~/store/clipWizard';
import { clipWizardCheckedAtom, clipWizardStoryboardAtom } from '~/store/clipWizard';
import { usePlanClipEffectsMutation } from '~/data-provider';
import { clipWizardErrorCode } from './errors';
import { useClipWizardModel } from './Model';
import { useLocalize } from '~/hooks';
import Notice from './Notice';

/** The template id a scene shows in the effects mode, or '' while none is chosen. */
export const sceneEffect = (scene: Record<string, unknown>): string => {
  const effect = scene.effect as { template?: unknown } | undefined;
  return typeof effect?.template === 'string' ? effect.template : '';
};

/** Every scene has its animation, so the effects clip can be rendered. */
export const effectsReady = (storyboard: ClipWizardStoryboardState | null): boolean =>
  !!storyboard &&
  storyboard.scenes.length > 0 &&
  storyboard.scenes.every((scene) => sceneEffect(scene) !== '');

/**
 * The effects mode's step on the storyboard: the AI picks an animation (chart, steps, map,
 * moving text...) for every scene from its narration. No picture or video is needed.
 */
export default function Effects({ config }: { config: TClipWizardConfigResponse }) {
  const localize = useLocalize();
  const [storyboard, setStoryboard] = useAtom(clipWizardStoryboardAtom);
  const setChecked = useSetAtom(clipWizardCheckedAtom);
  const [modelId] = useClipWizardModel(config);
  const plan = usePlanClipEffectsMutation();
  const [error, setError] = useState<TClipWizardErrorCode | null>(null);
  const labels = new Map((config.effects?.templates ?? []).map((t) => [t.id, t.label]));

  if (!storyboard || storyboard.scenes.length === 0) {
    return null;
  }
  const ready = effectsReady(storyboard);

  const choose = () => {
    setError(null);
    plan.mutate(
      { modelId, storyboard, footage: false },
      {
        onSuccess: (result) => {
          setChecked(null);
          setStoryboard(result.storyboard as ClipWizardStoryboardState);
        },
        onError: (err) => setError(clipWizardErrorCode(err)),
      },
    );
  };

  return (
    <section
      className="border-border-light flex flex-col gap-2 rounded-lg border px-3 py-3"
      aria-labelledby="clipwizard-effects-title"
      data-testid="clipwizard-effects"
    >
      <h3 id="clipwizard-effects-title" className="text-sm font-semibold">
        {localize('com_clipwizard_effects_title')}
      </h3>
      <p className="text-text-secondary text-xs">{localize('com_clipwizard_effects_hint')}</p>
      <div>
        <Button
          variant={ready ? 'outline' : 'default'}
          onClick={choose}
          disabled={plan.isLoading || !modelId}
          data-testid="clipwizard-effects-plan"
        >
          {plan.isLoading ? <Spinner className="size-4" /> : null}
          {localize(ready ? 'com_clipwizard_effects_again' : 'com_clipwizard_effects_plan')}
        </Button>
      </div>
      {plan.isLoading ? (
        <p role="status" className="text-text-secondary text-sm">
          {localize('com_clipwizard_effects_working')}
        </p>
      ) : null}
      {error ? <Notice code={error} /> : null}
      <ol className="flex flex-col gap-1 text-sm" data-testid="clipwizard-effects-list">
        {storyboard.scenes.map((scene, index) => {
          const id = sceneEffect(scene);
          return (
            <li key={index} className="flex flex-wrap gap-1">
              <span>{localize('com_clipwizard_effects_scene', { 0: index + 1 })}</span>
              <span className={id ? 'font-medium' : 'text-text-secondary'}>
                {id
                  ? (labels.get(id) ?? localize('com_clipwizard_effects_unknown'))
                  : localize('com_clipwizard_effects_none')}
              </span>
            </li>
          );
        })}
      </ol>
      {ready ? null : (
        <p className="text-text-secondary text-xs" data-testid="clipwizard-effects-needed">
          {localize('com_clipwizard_effects_needed')}
        </p>
      )}
    </section>
  );
}
