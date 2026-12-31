import { useAtomValue } from 'jotai';
import type { TClipWizardBuildMode, TClipWizardConfigResponse } from 'librechat-data-provider';
import { clipWizardBuildModeAtom } from '~/store/clipWizard';

/**
 * The only place the client reads which engine builds the clip. «افکت‌دار» counts as
 * «استوریبورد» only while the site has it switched off (its card is hidden then, and a project
 * saved in that mode must still open and render as a storyboard). Every other component asks
 * this hook instead of reading the atom, so the two modes never disagree.
 */
export function useClipBuildMode(
  config: Pick<TClipWizardConfigResponse, 'effects'> | undefined,
): TClipWizardBuildMode {
  const mode = useAtomValue(clipWizardBuildModeAtom);
  return mode === 'effects' && !config?.effects?.enabled ? 'storyboard' : mode;
}
