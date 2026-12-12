import fs from 'node:fs';
import path from 'node:path';
import { clipToolsSchema, CLIP_WIZARD_ERROR_CODES } from 'librechat-data-provider';
import type { EffectTemplate } from './types';
import {
  allowedEffectTemplates,
  effectProblems,
  effectsCheckScenes,
  footageFits,
  parseEffects,
} from './validate';
import { createEffectsServiceClient, splitForSpeech } from './client';
import { RemotionServiceError } from '../client';
import { EFFECT_TEMPLATES } from './catalog';

const root = path.resolve(__dirname, '../../../../..');
const read = (file: string) => fs.readFileSync(path.join(root, file), 'utf8');
const ALL = EFFECT_TEMPLATES.map((t) => t.id);
const config = (hyperframes: Record<string, unknown> = { enabled: true, templates: ALL }) =>
  clipToolsSchema.parse({ hyperframes });

describe('effects catalogue matches the worker (drift guard)', () => {
  const dir = path.join(root, 'deploy/hyperframes/templates');
  const ids = fs
    .readdirSync(dir)
    .filter((name) => !name.startsWith('_') && fs.existsSync(path.join(dir, name, 'index.html')))
    .sort();

  it('lists exactly the vetted template folders', () => {
    expect(ALL).toEqual(ids);
  });

  it.each(ids)('%s has the same family, footage, labels and props as its folder', (id) => {
    const html = fs.readFileSync(path.join(dir, id, 'index.html'), 'utf8');
    const meta = JSON.parse(fs.readFileSync(path.join(dir, id, 'meta.json'), 'utf8'));
    const declared = JSON.parse(
      /data-composition-variables='([^']*)'/.exec(html)?.[1] ?? '[]',
    ) as Array<Record<string, unknown>>;
    const t = EFFECT_TEMPLATES.find((x) => x.id === id) as EffectTemplate;
    expect(t).toMatchObject({
      family: meta.family,
      needsFootage: meta.needsFootage,
      label: meta.label,
      description: meta.description,
      use: meta.use,
    });
    expect(t.props.map((p) => p.id)).toEqual(declared.map((v) => v.id));
    for (const v of declared) {
      const p = t.props.find((x) => x.id === v.id);
      expect(p).toMatchObject({ type: v.type, hint: v.label });
      for (const key of ['maxLength', 'maxItems', 'min', 'max', 'options']) {
        expect(p?.[key as keyof typeof p]).toEqual(v[key]);
      }
    }
  });

  it('the job body has only the fields the worker accepts', () => {
    const input = read('deploy/hyperframes/src/input.mjs');
    const top = /const TOP = new Set\(\[([^\]]*)\]\)/.exec(input)?.[1] ?? '';
    const scene = /const SCENE = new Set\(\[([^\]]*)\]\)/.exec(input)?.[1] ?? '';
    const names = (list: string) => [...list.matchAll(/'([^']+)'/g)].map((m) => m[1]).sort();
    expect(names(top)).toEqual(
      [
        'aspectRatio',
        'assets',
        'audio',
        'captions',
        'lang',
        'maxDurationSec',
        'music',
        'scenes',
        'shortSide',
        'timeoutMs',
      ].sort(),
    );
    expect(names(scene)).toEqual(['durationSec', 'narration', 'props', 'template']);
  });

  it('the site config allows only vetted templates, all of them, and turns the mode on', () => {
    const yaml = read('config/librechat.saas.yaml');
    const block = /\n {2}hyperframes:\n([\s\S]*?)\n {2}maxConcurrent:/.exec(yaml)?.[1] ?? '';
    expect(block).toMatch(/^ {4}enabled: true$/m);
    const listed = [...block.matchAll(/^ {6}- ([a-z0-9-]+)$/gm)].map((m) => m[1]);
    expect(listed.sort()).toEqual([...ALL].sort());
  });

  it('the worker refuses the same markup the api refuses', () => {
    const worker = read('deploy/hyperframes/src/catalog.mjs');
    expect(worker).toContain('const MARKUP = /[<>]|javascript:|https?:\\/\\//i;');
  });
});

describe('effects validation', () => {
  const allowed = new Map(allowedEffectTemplates(config()).map((t) => [t.id, t]));

  it('accepts declared props and refuses everything else', () => {
    expect(
      effectProblems({ template: 'counter', props: { value: 12, suffix: 'نفر' } }, allowed, 's'),
    ).toEqual([]);
    expect(effectProblems({ template: 'counter', props: { value: '12' } }, allowed, 's')).toEqual([
      's.props.value: a number',
    ]);
    expect(effectProblems({ template: 'counter', props: { decimals: 3 } }, allowed, 's')).toEqual([
      's.props.decimals: between 0 and 2',
    ]);
    expect(effectProblems({ template: 'counter', props: { evil: 'x' } }, allowed, 's')).toEqual([
      's.props.evil: unknown prop',
    ]);
    expect(
      effectProblems({ template: 'line-chart', props: { direction: 'up' } }, allowed, 's')[0],
    ).toMatch(/one of rtl, ltr/);
    expect(
      effectProblems({ template: 'bar-chart', props: { accent: 'red' } }, allowed, 's')[0],
    ).toMatch(/colour/);
    expect(
      effectProblems(
        { template: 'bar-chart', props: { labels: 'a|b|c|d|e|f|g|h|i' } },
        allowed,
        's',
      )[0],
    ).toMatch(/at most 8 items/);
    for (const text of ['<b>x</b>', 'see https://x.example', 'javascript:alert(1)', 'a\u0007b']) {
      expect(
        effectProblems({ template: 'quote', props: { quote: text } }, allowed, 's')[0],
      ).toMatch(/plain text/);
    }
    expect(effectProblems({ template: '../x', props: {} }, allowed, 's')).toEqual([
      's.template: not an allowed template',
    ]);
    expect(effectProblems({ template: 'quote', props: {}, html: '<p>' }, allowed, 's')).toContain(
      's.html: unknown field',
    );
    expect(effectProblems('<div>', allowed, 's')).toEqual(['s: must be { template, props }']);
  });

  it('allows nothing while switched off or with an empty allow-list', () => {
    expect(allowedEffectTemplates(config({ enabled: false, templates: ALL }))).toEqual([]);
    expect(allowedEffectTemplates(config({ enabled: true, templates: [] }))).toEqual([]);
    expect(
      allowedEffectTemplates(config({ enabled: true, templates: ['steps'] })).map((t) => t.id),
    ).toEqual(['steps']);
  });

  it('offers footage templates only with footage', () => {
    expect(footageFits('none', false)).toBe(true);
    expect(footageFits('optional', false)).toBe(false);
    expect(footageFits('required', false)).toBe(false);
    expect(footageFits('optional', true)).toBe(true);
  });

  it('needs an effect on every scene', () => {
    const scenes = [{ effect: { template: 'counter', props: {} } }, { narration: 'x' }];
    const parsed = parseEffects(scenes, config());
    expect(parsed).toEqual({
      ok: false,
      errors: ['scenes[1].effect: must be { template, props }'],
    });
    expect(
      parseEffects([{ effect: { template: 'counter', props: { value: 3 } } }], config()),
    ).toEqual({
      ok: true,
      effects: [{ template: 'counter', props: { value: 3 } }],
    });
  });

  it('checks only length and narration of an effects scene', () => {
    expect(
      effectsCheckScenes([
        { type: 'image', duration_sec: 4, image: { source: 'ai', prompt: 'x' }, narration: 'n' },
      ]),
    ).toEqual([{ type: 'hook', headline: '-', duration_sec: 4, narration: 'n' }]);
  });
});

describe('free narration lines', () => {
  it('keeps short lines whole and splits long ones at sentence ends under the limit', () => {
    expect(splitForSpeech('  سلام   دنیا ')).toEqual(['سلام دنیا']);
    const sentence = 'این یک جملهٔ نسبتاً بلند فارسی است که می‌خواهیم آن را بشکنیم. ';
    const text = sentence.repeat(8);
    const parts = splitForSpeech(text, 150);
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) {
      expect(part.length).toBeLessThanOrEqual(150);
      expect(part.endsWith('.')).toBe(true);
    }
    expect(parts.join(' ')).toBe(text.trim());
    expect(parts.join(' ')).toContain('می\u200cخواهیم');
  });

  it('splits a long sentence without an end at spaces', () => {
    const parts = splitForSpeech('واژه '.repeat(100), 60);
    expect(parts.every((p) => p.length <= 60)).toBe(true);
    expect(parts.join(' ').split(' ').length).toBe(100);
  });
});

describe('effects worker client', () => {
  const target = { url: 'http://hyperframes:3300', token: 'h'.repeat(40) };

  it('sends the job with the bearer token and the idempotency key', async () => {
    const fetchImpl = jest.fn(
      async () =>
        new Response(
          JSON.stringify({ ok: true, jobId: 'e1', state: 'queued', stage: 'queued', progress: 0 }),
          { status: 202 },
        ),
    );
    const client = createEffectsServiceClient(target, fetchImpl as never);
    const view = await client.submit(
      {
        scenes: [],
        aspectRatio: '9:16',
        shortSide: 720,
        captions: true,
        lang: 'fa',
        assets: {},
        audio: { mode: 'none' },
        maxDurationSec: 90,
        timeoutMs: 1,
      },
      { idempotencyKey: 'job-1' },
    );
    expect(view.jobId).toBe('e1');
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://hyperframes:3300/jobs');
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${target.token}`);
    expect((init.headers as Record<string, string>)['Idempotency-Key']).toBe('job-1');
  });

  it('keeps 422 and 429 statuses, reports network failures as 503, and never names the engine', async () => {
    const answer = (status: number, body: unknown) => async () =>
      new Response(JSON.stringify(body), { status });
    const refused = createEffectsServiceClient(
      target,
      answer(422, { ok: false, error: 'invalid_input', message: 'x' }) as never,
    );
    await expect(refused.job('abcdef123456')).rejects.toMatchObject({
      status: 422,
      code: 'invalid_input',
    });
    const busy = createEffectsServiceClient(
      target,
      answer(429, { ok: false, error: 'busy' }) as never,
    );
    await expect(busy.job('abcdef123456')).rejects.toMatchObject({ status: 429, code: 'busy' });
    const down = createEffectsServiceClient(target, (async () => {
      throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });
    }) as never);
    const error = await down.health().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RemotionServiceError);
    expect(error).toMatchObject({ status: 503, code: 'unavailable' });
    expect(String((error as Error).message)).not.toMatch(/remotion|hyperframes/i);
  });
});

describe('no engine name reaches a user', () => {
  const ENGINE = /remotion|hyperframes/i;

  it('no UI string, in any language, names an engine', () => {
    const locales = path.join(root, 'client/src/locales');
    for (const lang of fs.readdirSync(locales)) {
      const file = path.join(locales, lang, 'translation.json');
      if (!fs.existsSync(file)) {
        continue;
      }
      const strings = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, string>;
      for (const [key, value] of Object.entries(strings)) {
        if (key.startsWith('com_clip')) {
          expect(`${lang}:${key}=${value}`).not.toMatch(ENGINE);
        }
      }
    }
  });

  it('the wizard components carry no engine name in visible text', () => {
    const dir = path.join(root, 'client/src/components/ClipWizard');
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith('.tsx') && !name.endsWith('.ts')) {
        continue;
      }
      /** Comments may name the worker that made an asset; code and copy may not */
      const source = fs
        .readFileSync(path.join(dir, name), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '');
      expect(`${name}: ${source}`).not.toMatch(ENGINE);
    }
  });

  it('no error code the wizard or the job card can show names an engine', () => {
    expect(CLIP_WIZARD_ERROR_CODES.join(' ')).not.toMatch(ENGINE);
    const jobs = read('packages/api/src/clip/jobs.ts');
    const codes = /export type ClipJobErrorCode =([\s\S]*?);/.exec(jobs)?.[1] ?? '';
    expect(codes).not.toMatch(ENGINE);
    const card = read('client/src/components/Chat/Messages/Content/MediaJob.tsx');
    expect(card).not.toMatch(/['"`][^'"`]*(Remotion|HyperFrames)[^'"`]*['"`]/);
  });

  it('the stages the effects worker reports are the ones the card already names', () => {
    const server = read('deploy/hyperframes/src/server.mjs');
    const stages = [...server.matchAll(/setStage\('([a-z]+)'/g)].map((m) => m[1]);
    const card = read('client/src/components/Chat/Messages/Content/MediaJob.tsx');
    for (const stage of new Set(stages)) {
      expect(card).toContain(`  ${stage}: 'com_clip_job_stage_`);
    }
  });
});
