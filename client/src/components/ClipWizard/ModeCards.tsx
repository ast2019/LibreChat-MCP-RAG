import { useId } from 'react';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import type { TClipWizardBuildMode, TClipWizardConfigResponse } from 'librechat-data-provider';
import type { TranslationKeys } from '~/hooks';
import {
  clipWizardBuildModeAtom,
  clipWizardImagesAtom,
  clipWizardMusicAtom,
  clipWizardQuickConfirmedAtom,
  clipWizardSettingsConfirmedAtom,
  clipWizardVoiceIdAtom,
  defaultClipWizardImages,
} from '~/store/clipWizard';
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
    { mode: 'quick', title: 'com_clipwizard_build_quick', hint: 'com_clipwizard_build_quick_hint' },
  ];

/** The mode in effect: «افکت‌دار» counts as «استوری‌بورد» while the site has it switched off. */
export function useClipBuildMode(
  config: Pick<TClipWizardConfigResponse, 'effects'> | undefined,
): TClipWizardBuildMode {
  const mode = useAtomValue(clipWizardBuildModeAtom);
  return mode === 'effects' && !config?.effects?.enabled ? 'storyboard' : mode;
}

/**
 * How the clip is made, as three cards with a one-line explanation each. The card of the effects
 * mode is not shown when the site has it off. «سریع» fills the defaults (a free voice, the first
 * music track and free pictures) and skips the settings step, so the AI can write at once; the
 * server then drafts a short clip of about 30 s in one fixed theme. Everything it filled stays
 * editable in the settings and storyboard steps.
 */
export default function ModeCards({ config }: { config: TClipWizardConfigResponse }) {
  const localize = useLocalize();
  const name = useId();
  const setMode = useSetAtom(clipWizardBuildModeAtom);
  const mode = useClipBuildMode(config);
  const [voiceId, setVoiceId] = useAtom(clipWizardVoiceIdAtom);
  const [music, setMusic] = useAtom(clipWizardMusicAtom);
  const [confirmed, setConfirmed] = useAtom(clipWizardSettingsConfirmedAtom);
  const [quickConfirmed, setQuickConfirmed] = useAtom(clipWizardQuickConfirmedAtom);
  const [images, setImages] = useAtom(clipWizardImagesAtom);
  const cards = CARDS.filter((card) => card.mode !== 'effects' || config.effects?.enabled);

  const choose = (next: TClipWizardBuildMode) => {
    setMode(next);
    if (next !== 'quick') {
      if (quickConfirmed) {
        setConfirmed(false);
        setQuickConfirmed(false);
      }
      return;
    }
    if (!voiceId) {
      const free =
        config.voices.find((voice) => voice.lang === 'fa' && voice.priceHint === 'free') ??
        config.voices.find((voice) => voice.priceHint === 'free');
      if (free) {
        setVoiceId(free.id);
      }
    }
    if (!music && (config.music?.length ?? 0) > 0) {
      setMusic(config.music?.[0] ?? '');
    }
    /** «سریع» is free: a paid picture source (OpenRouter, Higgsfield) is replaced by the free default */
    if (images.source !== 'builtin' && images.source !== 'stock') {
      setImages(defaultClipWizardImages(config.imageSources));
    }
    if (!confirmed) {
      setConfirmed(true);
      setQuickConfirmed(true);
    }
  };

  return (
    <fieldset className="flex flex-col gap-2" data-testid="clipwizard-build-modes">
      <legend className="mb-1 text-sm font-medium">{localize('com_clipwizard_build_label')}</legend>
      <div className="grid gap-2 sm:grid-cols-3">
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
                  onChange={() => choose(card.mode)}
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
      {mode === 'quick' ? (
        <p className="text-text-secondary text-xs" data-testid="clipwizard-build-quick-note">
          {localize('com_clipwizard_build_quick_note')}
        </p>
      ) : null}
    </fieldset>
  );
}
