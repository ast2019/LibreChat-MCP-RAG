import { useId } from 'react';
import { useSetAtom } from 'jotai';
import type { TClipWizardBuildMode, TClipWizardConfigResponse } from 'librechat-data-provider';
import type { TranslationKeys } from '~/hooks';
import { clipWizardBuildModeAtom } from '~/store/clipWizard';
import { useClipBuildMode } from './useClipBuildMode';
import { useLocalize } from '~/hooks';

const CARDS: Array<{ mode: TClipWizardBuildMode; title: TranslationKeys; hint: TranslationKeys }> =
  [
    {
      mode: 'storyboard',
      title: 'com_clipwizard_build_storyboard',
      hint: 'com_clipwizard_build_storyboard_hint',
    },
    {
      mode: 'effects',
      title: 'com_clipwizard_build_effects',
      hint: 'com_clipwizard_build_effects_hint',
    },
  ];

/**
 * How the clip is made, as two cards with a one-line explanation each. The card of the effects
 * mode is not shown when the site has it off. Choosing a card only sets the mode; each mode keeps
 * its own rules on the later steps.
 */
export default function ModeCards({ config }: { config: TClipWizardConfigResponse }) {
  const localize = useLocalize();
  const name = useId();
  const setMode = useSetAtom(clipWizardBuildModeAtom);
  const mode = useClipBuildMode(config);
  const cards = CARDS.filter((card) => card.mode !== 'effects' || config.effects?.enabled);

  return (
    <fieldset className="flex flex-col gap-2" data-testid="clipwizard-build-modes">
      <legend className="mb-1 text-sm font-medium">{localize('com_clipwizard_build_label')}</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {cards.map((card) => {
          const selected = mode === card.mode;
          const hintId = `${name}-${card.mode}-hint`;
          const titleId = `${name}-${card.mode}-title`;
          return (
            <label
              key={card.mode}
              data-testid={`clipwizard-build-${card.mode}`}
              className={`focus-within:ring-ring-primary flex cursor-pointer flex-col gap-1 rounded-lg border px-3 py-2 text-sm focus-within:ring-2 ${
                selected ? 'border-border-heavy bg-surface-tertiary' : 'border-border-light'
              }`}
            >
              <span className="flex items-center gap-2 font-medium">
                <input
                  type="radio"
                  name={name}
                  value={card.mode}
                  checked={selected}
                  onChange={() => setMode(card.mode)}
                  aria-labelledby={titleId}
                  aria-describedby={hintId}
                />
                <span id={titleId}>{localize(card.title)}</span>
              </span>
              <span id={hintId} className="text-text-secondary text-xs">
                {localize(card.hint)}
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
