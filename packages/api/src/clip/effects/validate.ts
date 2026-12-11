import type { TClipToolsConfig } from 'librechat-data-provider';
import type { ClipEffect, EffectFootage, EffectTemplate } from './types';
import { EFFECT_TEMPLATES } from './catalog';

const COLOR = /^#[0-9a-fA-F]{6}$/;
const MAX_STRING = 2000;
/** Markup and links are refused in text props (the worker refuses them too, and templates use textContent) */
const MARKUP = /[<>]|javascript:|https?:\/\//i;
/** Control characters other than tab and newline */
const isControl = (text: string): boolean =>
  [...text].some((ch) => {
    const code = ch.charCodeAt(0);
    return (code < 32 && code !== 9 && code !== 10) || code === 127;
  });

const BY_ID = new Map(EFFECT_TEMPLATES.map((t) => [t.id, t]));

export const findEffectTemplate = (id: string): EffectTemplate | undefined => BY_ID.get(id);

/** Whether a template may be offered: no footage is always fine, the others only with footage. */
export const footageFits = (needs: EffectFootage, hasFootage: boolean): boolean =>
  needs === 'none' || hasFootage;

/** The templates this deployment allows (`clipTools.hyperframes.templates`), in catalogue order. */
export function allowedEffectTemplates(
  config: Pick<TClipToolsConfig, 'hyperframes'>,
  hasFootage = false,
): EffectTemplate[] {
  if (!config.hyperframes.enabled) {
    return [];
  }
  const allow = new Set(config.hyperframes.templates);
  return EFFECT_TEMPLATES.filter((t) => allow.has(t.id) && footageFits(t.needsFootage, hasFootage));
}

/** Problems with one scene's effect, as `field: message` strings (empty when it is valid). */
export function effectProblems(
  effect: unknown,
  allowed: ReadonlyMap<string, EffectTemplate>,
  at: string,
): string[] {
  if (effect == null || typeof effect !== 'object' || Array.isArray(effect)) {
    return [`${at}: must be { template, props }`];
  }
  const { template: id, props, ...rest } = effect as Record<string, unknown>;
  const problems = Object.keys(rest).map((key) => `${at}.${key}: unknown field`);
  const template = typeof id === 'string' ? allowed.get(id) : undefined;
  if (!template) {
    return [...problems, `${at}.template: not an allowed template`];
  }
  if (props == null || typeof props !== 'object' || Array.isArray(props)) {
    return [...problems, `${at}.props: must be a JSON object`];
  }
  const declared = new Map(template.props.map((p) => [p.id, p]));
  for (const [key, value] of Object.entries(props as Record<string, unknown>)) {
    const prop = declared.get(key);
    const path = `${at}.props.${key}`;
    if (!prop) {
      problems.push(`${path}: unknown prop`);
      continue;
    }
    if (prop.type === 'number') {
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        problems.push(`${path}: a number`);
      } else if ((prop.min != null && value < prop.min) || (prop.max != null && value > prop.max)) {
        problems.push(`${path}: between ${prop.min} and ${prop.max}`);
      }
      continue;
    }
    if (typeof value !== 'string') {
      problems.push(`${path}: a string`);
      continue;
    }
    if (prop.type === 'color') {
      if (!COLOR.test(value)) {
        problems.push(`${path}: a colour like #ffb703`);
      }
      continue;
    }
    const max = Math.min(MAX_STRING, prop.maxLength ?? MAX_STRING);
    if (value.length > max) {
      problems.push(`${path}: at most ${max} characters`);
    }
    if (MARKUP.test(value) || isControl(value)) {
      problems.push(`${path}: plain text only, no markup or links`);
    }
    if (prop.maxItems && value.split('|').length > prop.maxItems) {
      problems.push(`${path}: at most ${prop.maxItems} items separated by |`);
    }
    if (prop.options && !prop.options.includes(value)) {
      problems.push(`${path}: one of ${prop.options.join(', ')}`);
    }
  }
  return problems;
}

export type EffectsParse = { ok: true; effects: ClipEffect[] } | { ok: false; errors: string[] };

/**
 * The effect of every scene of a storyboard (`scenes[i].effect`), checked against the allowed
 * templates. Every scene must have one.
 */
export function parseEffects(
  scenes: unknown,
  config: Pick<TClipToolsConfig, 'hyperframes'>,
  hasFootage = false,
): EffectsParse {
  const allowed = new Map(allowedEffectTemplates(config, hasFootage).map((t) => [t.id, t]));
  if (!Array.isArray(scenes) || scenes.length === 0) {
    return { ok: false, errors: ['scenes: at least one scene'] };
  }
  const errors: string[] = [];
  const effects: ClipEffect[] = [];
  scenes.forEach((scene: unknown, i) => {
    const effect =
      scene != null && typeof scene === 'object'
        ? (scene as { effect?: unknown }).effect
        : undefined;
    const problems = effectProblems(effect, allowed, `scenes[${i}].effect`);
    if (problems.length) {
      errors.push(...problems);
      return;
    }
    const { template, props } = effect as ClipEffect;
    effects.push({ template, props: { ...props } });
  });
  return errors.length ? { ok: false, errors: errors.slice(0, 10) } : { ok: true, effects };
}

/**
 * The scenes of an effects clip as the storyboard check sees them: an effects clip shows its
 * templates, not the scene types, so only each scene's length and narration are checked (and
 * kept). A picture a scene still names is never fetched or charged.
 */
export function effectsCheckScenes(scenes: unknown): unknown {
  if (!Array.isArray(scenes)) {
    return scenes;
  }
  return scenes.map((scene: unknown) => {
    const s = scene != null && typeof scene === 'object' ? (scene as Record<string, unknown>) : {};
    return { type: 'hook', headline: '-', duration_sec: s.duration_sec, narration: s.narration };
  });
}
