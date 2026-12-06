import { useRef, useState } from 'react';
import { useAtom, useAtomValue } from 'jotai';
import { ImagePlus, Sparkles, Trash2 } from 'lucide-react';
import { Button, Dropdown, Spinner, Textarea } from '@librechat/client';
import type {
  TClipWizardConfigResponse,
  TClipWizardErrorCode,
  TClipWizardStockSearchHit,
} from 'librechat-data-provider';
import {
  useSceneAiClipWizardMutation,
  useScenePromptClipWizardMutation,
  useSceneSvgClipWizardMutation,
  useSceneUploadClipWizardMutation,
  useStockPickClipWizardMutation,
  useStockSearchClipWizardMutation,
} from '~/data-provider';
import {
  clipWizardImagesAtom,
  clipWizardSceneImageKindAtom,
  clipWizardSceneImagePromptAtom,
  clipWizardSceneImagePreviewAtom,
  clipWizardStoryboardAtom,
} from '~/store/clipWizard';
import { clipWizardErrorCode } from './errors';
import { useClipWizardModel } from './Model';
import { useLocalize } from '~/hooks';
import Notice from './Notice';

/** Scene types that can carry a picture. */
export const IMAGE_SCENES: ReadonlySet<string> = new Set(['image', 'split', 'logo']);

type Kind = 'svg' | 'ai' | 'upload' | 'stock';
type Picture = Record<string, unknown>;

/** The SVG as an image source: it is only ever shown through `<img>`, never as inline HTML. */
export const svgDataUrl = (svg: string): string =>
  `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(svg)))}`;

const ALLOWED_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

const toBase64 = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

/** Whether this deployment offers any way to give a scene a picture. */
export const sceneImagesOffered = (config: TClipWizardConfigResponse): boolean =>
  config.sceneImages.svg ||
  config.sceneImages.upload ||
  config.imageSources.ai ||
  config.imageSources.higgsfield ||
  config.imageSources.stock;

/**
 * The picture of one scene. SVG and AI are made now so the user sees the result before the clip
 * render; stock shows search thumbs to pick from; upload is the user's own file.
 */
export default function SceneImage({
  config,
  index,
  scene,
  aspectRatio,
  onChange,
}: {
  config: TClipWizardConfigResponse;
  index: number;
  scene: Picture;
  aspectRatio: string;
  onChange: (image: Picture | null) => void;
}) {
  const localize = useLocalize();
  const [modelId] = useClipWizardModel(config);
  const svgMutation = useSceneSvgClipWizardMutation();
  const aiMutation = useSceneAiClipWizardMutation();
  const uploadMutation = useSceneUploadClipWizardMutation();
  const promptMutation = useScenePromptClipWizardMutation();
  const stockMutation = useStockSearchClipWizardMutation();
  const stockPickMutation = useStockPickClipWizardMutation();
  const storyboard = useAtomValue(clipWizardStoryboardAtom);
  const [images, setImages] = useAtom(clipWizardImagesAtom);
  const [kinds_, setKinds] = useAtom(clipWizardSceneImageKindAtom);
  const [prompts, setPrompts] = useAtom(clipWizardSceneImagePromptAtom);
  const [previews, setPreviews] = useAtom(clipWizardSceneImagePreviewAtom);
  const aiOffered = config.imageSources.ai || config.imageSources.higgsfield;
  const kinds: Kind[] = [
    ...(config.sceneImages.svg ? (['svg'] as const) : []),
    ...(config.imageSources.stock ? (['stock'] as const) : []),
    ...(aiOffered ? (['ai'] as const) : []),
    ...(config.sceneImages.upload ? (['upload'] as const) : []),
  ];
  const kind: Kind = kinds_[index] && kinds.includes(kinds_[index]) ? kinds_[index] : kinds[0];
  const setKind = (value: Kind) => setKinds((all) => ({ ...all, [index]: value }));
  const prompt = prompts[index] ?? '';
  const setPrompt = (value: string) => setPrompts((all) => ({ ...all, [index]: value }));
  const preview = previews[index];
  const setPreview = (value: string | undefined) =>
    setPreviews((all) => {
      if (!value) {
        const { [index]: _drop, ...rest } = all;
        return rest;
      }
      return { ...all, [index]: value };
    });
  const [animated, setAnimated] = useState(false);
  const [error, setError] = useState<TClipWizardErrorCode | null>(null);
  const [tooBig, setTooBig] = useState(false);
  const [stockHits, setStockHits] = useState<TClipWizardStockSearchHit[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const current = scene.image as Picture | undefined;
  const busy =
    svgMutation.isLoading ||
    aiMutation.isLoading ||
    uploadMutation.isLoading ||
    promptMutation.isLoading ||
    stockMutation.isLoading ||
    stockPickMutation.isLoading;
  const perImage = images.modelId
    ? config.imageModels.find((model) => model.id === images.modelId)?.credits
    : config.imageModels[0]?.credits;
  const ratio = ['9:16', '4:5', '1:1', '16:9'].includes(aspectRatio)
    ? (aspectRatio as '9:16' | '4:5' | '1:1' | '16:9')
    : undefined;

  const kindLabel: Record<Kind, string> = {
    svg: localize('com_clipwizard_img_kind_svg'),
    stock: localize('com_clipwizard_img_kind_stock'),
    ai: localize('com_clipwizard_img_kind_ai'),
    upload: localize('com_clipwizard_img_kind_upload'),
  };

  const clearPicture = () => {
    setPreview(undefined);
    onChange(null);
  };

  /** One click: write a description from the scene, then draw the SVG. */
  const buildSvgFromScene = () => {
    if (!modelId || !storyboard || busy) {
      return;
    }
    setError(null);
    promptMutation.mutate(
      { modelId, storyboard, scene: index, kind: 'svg' },
      {
        onSuccess: (written) => {
          setPrompt(written.prompt);
          svgMutation.mutate(
            {
              modelId,
              prompt: written.prompt,
              animated,
              ...(ratio ? { aspectRatio: ratio } : {}),
            },
            {
              onSuccess: (result) => {
                setPreview(svgDataUrl(result.svg));
                onChange({ source: 'svg', svg: result.svg });
              },
              onError: (err) => setError(clipWizardErrorCode(err)),
            },
          );
        },
        onError: (err) => setError(clipWizardErrorCode(err)),
      },
    );
  };

  const generateSvg = () => {
    const text = prompt.trim();
    if (!text || !modelId || busy) {
      return;
    }
    setError(null);
    svgMutation.mutate(
      {
        modelId,
        prompt: text,
        animated,
        ...(ratio ? { aspectRatio: ratio } : {}),
      },
      {
        onSuccess: (result) => {
          setPreview(svgDataUrl(result.svg));
          onChange({ source: 'svg', svg: result.svg });
        },
        onError: (err) => setError(clipWizardErrorCode(err)),
      },
    );
  };

  /** Make the AI picture now and keep the exact file for the clip. */
  const generateAiNow = () => {
    const text = prompt.trim();
    if (!text || busy) {
      return;
    }
    setError(null);
    let source: 'openrouter' | 'higgsfield' = 'openrouter';
    if (images.source === 'higgsfield' || images.source === 'openrouter') {
      source = images.source;
    } else if (config.imageSources.higgsfield) {
      source = 'higgsfield';
    }
    const model =
      images.modelId ??
      config.imageModels.find((item) => item.source === source)?.id ??
      config.imageModels[0]?.id;
    if (images.source === 'builtin' || images.source === 'stock') {
      setImages({
        source,
        ...(model ? { modelId: model } : {}),
        ...(images.maxCredits != null ? { maxCredits: images.maxCredits } : {}),
      });
    }
    aiMutation.mutate(
      {
        prompt: text,
        ...(ratio ? { aspectRatio: ratio } : {}),
        ...(model ? { modelId: model } : {}),
        source,
        ...(images.maxCredits != null ? { maxCredits: images.maxCredits } : {}),
      },
      {
        onSuccess: (result) => {
          setPreview(`data:${result.mime};base64,${result.base64}`);
          onChange({ source: 'file', file_id: result.fileId });
        },
        onError: (err) => setError(clipWizardErrorCode(err)),
      },
    );
  };

  const writeFromScene = () => {
    if (!modelId || !storyboard || busy) {
      return;
    }
    setError(null);
    promptMutation.mutate(
      { modelId, storyboard, scene: index, kind: kind === 'svg' ? 'svg' : 'ai' },
      {
        onSuccess: (result) => setPrompt(result.prompt),
        onError: (err) => setError(clipWizardErrorCode(err)),
      },
    );
  };

  const searchStock = () => {
    const text = prompt.trim();
    if (!text || busy) {
      return;
    }
    setError(null);
    setStockHits([]);
    const preferred = config.imageSources.stockProviders?.find(
      (id): id is 'pexels' | 'unsplash' | 'pixabay' | 'openverse' =>
        id === 'unsplash' || id === 'pexels' || id === 'pixabay' || id === 'openverse',
    );
    stockMutation.mutate(
      {
        query: text,
        ...(ratio ? { aspectRatio: ratio } : {}),
        ...(preferred ? { provider: preferred } : {}),
      },
      {
        onSuccess: (result) => setStockHits(result.results),
        onError: (err) => setError(clipWizardErrorCode(err)),
      },
    );
  };

  const pickStock = (hit: TClipWizardStockSearchHit) => {
    if (busy) {
      return;
    }
    setError(null);
    stockPickMutation.mutate(
      {
        query: hit.query,
        id: hit.id,
        provider: hit.provider,
        ...(ratio ? { aspectRatio: ratio } : {}),
      },
      {
        onSuccess: (result) => {
          setPreview(`data:${result.mime};base64,${result.base64}`);
          onChange({ source: 'file', file_id: result.fileId });
        },
        onError: (err) => setError(clipWizardErrorCode(err)),
      },
    );
  };

  const upload = async (file: File | undefined) => {
    if (!file) {
      return;
    }
    setError(null);
    setTooBig(false);
    if (file.size > config.sceneImages.maxUploadMb * 1024 * 1024) {
      setTooBig(true);
      return;
    }
    if (!ALLOWED_TYPES.includes(file.type)) {
      setError('invalid_image');
      return;
    }
    const base64 = await toBase64(file).catch(() => '');
    if (base64.length < 16) {
      setError('invalid_image');
      return;
    }
    uploadMutation.mutate(
      { base64 },
      {
        onSuccess: (result) => {
          setPreview(`data:${result.mime};base64,${base64}`);
          onChange({ source: 'file', file_id: result.fileId });
        },
        onError: (err) => setError(clipWizardErrorCode(err)),
      },
    );
  };

  const currentLabel = (source: unknown): string => {
    if (source === 'ai') {
      return localize('com_clipwizard_img_current_ai');
    }
    if (source === 'stock') {
      return localize('com_clipwizard_img_current_stock');
    }
    if (source === 'file') {
      return localize('com_clipwizard_img_current_file');
    }
    return localize('com_clipwizard_img_current_other');
  };

  let kindCost: JSX.Element | null = (
    <p className="text-text-secondary text-xs">{localize('com_clipwizard_img_stock_hint')}</p>
  );
  if (kind === 'svg') {
    kindCost = (
      <p className="text-text-secondary text-xs">{localize('com_clipwizard_img_svg_cost')}</p>
    );
  } else if (kind === 'ai') {
    kindCost = (
      <p
        className="text-text-secondary text-xs"
        data-testid={`clipwizard-sceneimage-cost-${index}`}
      >
        {perImage != null
          ? localize('com_clipwizard_img_ai_now_cost', { 0: perImage })
          : localize('com_clipwizard_img_ai_now_cost_unknown')}
      </p>
    );
  } else if (kind === 'upload') {
    kindCost = null;
  }

  if (kinds.length === 0) {
    return null;
  }

  return (
    <fieldset
      className="border-border-light flex flex-col gap-2 rounded-lg border px-3 py-2"
      data-testid={`clipwizard-sceneimage-${index}`}
    >
      <legend className="px-1 text-sm font-medium">
        {localize('com_clipwizard_img_title', { 0: index + 1 })}
      </legend>
      {current ? (
        <div className="flex items-center gap-2 text-sm">
          {preview || (current.source === 'svg' && typeof current.svg === 'string') ? (
            <img
              src={
                preview ?? (typeof current.svg === 'string' ? svgDataUrl(current.svg) : undefined)
              }
              alt={localize('com_clipwizard_img_alt', { 0: index + 1 })}
              className="border-border-light h-20 rounded border object-cover"
              data-testid={`clipwizard-sceneimage-preview-${index}`}
            />
          ) : (
            <span data-testid={`clipwizard-sceneimage-current-${index}`}>
              {currentLabel(current.source)}
            </span>
          )}
          <Button
            size="sm"
            variant="outline"
            onClick={clearPicture}
            aria-label={localize('com_clipwizard_img_remove', { 0: index + 1 })}
            data-testid={`clipwizard-sceneimage-remove-${index}`}
          >
            <Trash2 className="size-4" aria-hidden="true" />
          </Button>
        </div>
      ) : (
        <p className="text-text-secondary text-xs">{localize('com_clipwizard_img_none')}</p>
      )}
      <div className="flex flex-col gap-1 text-sm">
        <span id={`clipwizard-img-kind-${index}`}>{localize('com_clipwizard_img_kind')}</span>
        <Dropdown
          value={kind}
          onChange={(value) => setKind(value as Kind)}
          options={kinds.map((item) => ({ value: item, label: kindLabel[item] }))}
          aria-labelledby={`clipwizard-img-kind-${index}`}
          testId={`clipwizard-sceneimage-kind-${index}`}
          variant="field"
        />
      </div>
      {kind === 'upload' ? (
        <div className="flex flex-col gap-1">
          <input
            ref={input}
            type="file"
            accept={ALLOWED_TYPES.join(',')}
            className="sr-only"
            tabIndex={-1}
            data-testid={`clipwizard-sceneimage-file-${index}`}
            onChange={(event) => {
              void upload(event.target.files?.[0]);
              event.target.value = '';
            }}
          />
          <div>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => input.current?.click()}
            >
              {uploadMutation.isLoading ? (
                <Spinner className="size-4" />
              ) : (
                <ImagePlus className="size-4" aria-hidden="true" />
              )}
              {current
                ? localize('com_clipwizard_img_replace')
                : localize('com_clipwizard_img_choose')}
            </Button>
          </div>
          <p className="text-text-secondary text-xs">
            {localize('com_clipwizard_img_upload_hint', { 0: config.sceneImages.maxUploadMb })}
          </p>
          {tooBig ? (
            <p role="alert" className="text-text-destructive text-xs">
              {localize('com_clipwizard_img_too_big', { 0: config.sceneImages.maxUploadMb })}
            </p>
          ) : null}
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <label className="flex flex-col gap-1 text-sm">
            {kind === 'stock'
              ? localize('com_clipwizard_img_stock_query')
              : localize('com_clipwizard_img_prompt')}
            <Textarea
              value={prompt}
              rows={2}
              maxLength={kind === 'svg' ? 600 : 500}
              placeholder={
                kind === 'stock'
                  ? localize('com_clipwizard_img_stock_placeholder')
                  : localize('com_clipwizard_img_prompt_placeholder')
              }
              onChange={(event) => setPrompt(event.target.value)}
            />
          </label>
          {kind === 'svg' ? (
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={animated}
                onChange={(event) => setAnimated(event.target.checked)}
              />
              {localize('com_clipwizard_img_animated')}
            </label>
          ) : null}
          {kindCost}
          <div className="flex flex-wrap gap-2">
            {kind === 'svg' ? (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy || !modelId || !storyboard}
                  onClick={buildSvgFromScene}
                  data-testid={`clipwizard-sceneimage-build-${index}`}
                >
                  {promptMutation.isLoading || svgMutation.isLoading ? (
                    <Spinner className="size-4" />
                  ) : (
                    <Sparkles className="size-4" aria-hidden="true" />
                  )}
                  {localize('com_clipwizard_img_build_svg')}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy || !prompt.trim() || !modelId}
                  onClick={generateSvg}
                  data-testid={`clipwizard-sceneimage-generate-${index}`}
                >
                  {svgMutation.isLoading ? <Spinner className="size-4" /> : null}
                  {current
                    ? localize('com_clipwizard_img_regenerate')
                    : localize('com_clipwizard_img_generate')}
                </Button>
              </>
            ) : null}
            {kind === 'ai' ? (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy || !prompt.trim()}
                  onClick={generateAiNow}
                  data-testid={`clipwizard-sceneimage-generate-${index}`}
                >
                  {aiMutation.isLoading ? <Spinner className="size-4" /> : null}
                  {current
                    ? localize('com_clipwizard_img_regenerate')
                    : localize('com_clipwizard_img_generate_ai_now')}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy || !modelId || !storyboard}
                  onClick={writeFromScene}
                  data-testid={`clipwizard-sceneimage-write-${index}`}
                >
                  {promptMutation.isLoading ? (
                    <Spinner className="size-4" />
                  ) : (
                    <Sparkles className="size-4" aria-hidden="true" />
                  )}
                  {localize('com_clipwizard_img_write')}
                </Button>
              </>
            ) : null}
            {kind === 'stock' ? (
              <Button
                size="sm"
                variant="outline"
                disabled={busy || !prompt.trim()}
                onClick={searchStock}
                data-testid={`clipwizard-sceneimage-stock-${index}`}
              >
                {stockMutation.isLoading ? <Spinner className="size-4" /> : null}
                {localize('com_clipwizard_img_stock_search')}
              </Button>
            ) : null}
          </div>
          {kind === 'svg' && !modelId ? (
            <p role="alert" className="text-text-destructive text-xs">
              {localize('com_clipwizard_model_empty')}
            </p>
          ) : null}
          {kind === 'stock' && stockHits.length > 0 ? (
            <ul
              className="grid grid-cols-2 gap-2 sm:grid-cols-3"
              data-testid={`clipwizard-sceneimage-stock-results-${index}`}
            >
              {stockHits.map((hit) => (
                <li key={`${hit.provider}-${hit.id}`}>
                  <button
                    type="button"
                    className="border-border-light flex w-full flex-col gap-1 rounded-lg border p-1.5 text-start"
                    onClick={() => pickStock(hit)}
                    data-testid={`clipwizard-sceneimage-stock-hit-${index}-${hit.id}`}
                  >
                    <img
                      src={`data:${hit.thumbMime};base64,${hit.thumbBase64}`}
                      alt={hit.creditText}
                      className="aspect-video w-full rounded-md object-cover"
                    />
                    <span className="text-text-secondary text-xs">{hit.creditText}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {kind === 'svg' || kind === 'ai' ? (
            <p
              className="text-text-secondary text-xs"
              data-testid={`clipwizard-sceneimage-write-cost-${index}`}
            >
              {localize('com_clipwizard_img_write_cost')}
            </p>
          ) : null}
        </div>
      )}
      {error ? <Notice code={error} /> : null}
    </fieldset>
  );
}
