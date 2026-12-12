/** Families of the effects templates (the map's Phase 4 list). */
export type EffectFamily =
  | 'typography'
  | 'titlecards'
  | 'lower-thirds'
  | 'data-charts'
  | 'maps'
  | 'steps-timeline'
  | 'handdrawn'
  | 'backgrounds'
  | 'transitions'
  | 'motion-atoms'
  | 'captions-text'
  | 'examples';

export type EffectFootage = 'none' | 'optional' | 'required';

/** One declared prop of a template (`data-composition-variables`), as the worker checks it. */
export interface EffectProp {
  id: string;
  type: 'string' | 'number' | 'color';
  /** What the prop is for, for the planner */
  hint: string;
  maxLength?: number;
  /** Items in a `|`-separated list */
  maxItems?: number;
  min?: number;
  max?: number;
  options?: string[];
}

/** A vetted template as the api knows it (no HTML). */
export interface EffectTemplate {
  id: string;
  family: EffectFamily;
  needsFootage: EffectFootage;
  /** Persian name the user sees */
  label: string;
  /** Persian one-line description the user sees */
  description: string;
  /** When the planner should pick it (English, for the model) */
  use: string;
  minSec: number;
  maxSec: number;
  props: EffectProp[];
  /** A prop the worker fills from the scene narration when it is left empty */
  narrationProp?: string;
}

/** What one scene of an effects clip shows. */
export interface ClipEffect {
  template: string;
  props: Record<string, string | number>;
}
