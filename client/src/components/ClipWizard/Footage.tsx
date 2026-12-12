import { useRef, useState } from 'react';
import { useAtom } from 'jotai';
import { Film, Upload } from 'lucide-react';
import { Button, Spinner, Textarea } from '@librechat/client';
import type {
  TClipWizardConfigResponse,
  TClipWizardErrorCode,
  TClipWizardStockSearchHit,
} from 'librechat-data-provider';
import {
  useStockPickClipWizardMutation,
  useStockSearchClipWizardMutation,
  useUploadVideoClipWizardMutation,
} from '~/data-provider';
import {
  clipWizardFootageHitsAtom,
  clipWizardFootageProgressAtom,
  clipWizardSceneImagePromptAtom,
} from '~/store/clipWizard';
import { clipWizardErrorCode } from './errors';
import { useLocalize } from '~/hooks';
import Notice from './Notice';

type Picture = Record<string, unknown>;

/** Whether the server can find footage to pick from (a video-capable stock source is active). */
export const footageSearchOffered = (config: TClipWizardConfigResponse): boolean =>
  config.imageSources.stock &&
  (Boolean(config.imageSources.stockVideos) ||
    (config.imageSources.footageSources?.length ?? 0) > 0);

/** Whether the user may upload their own video (`clipTools.uploads.enabled`). */
export const footageUploadOffered = (config: TClipWizardConfigResponse): boolean =>
  Boolean(config.uploads?.enabled);

/** Footage can be given to a scene by search, by upload, or both. */
export const footageOffered = (config: TClipWizardConfigResponse): boolean =>
  footageSearchOffered(config) || footageUploadOffered(config);

/**
 * Footage for one scene: candidates from the active sources with their licence and credit, the
 * user's own video with a progress bar, or no footage at all. Search and upload each show only when
 * the server says they are on.
 */
export default function Footage({
  config,
  index,
  aspectRatio,
  hasPicture,
  onChange,
  onPreview,
}: {
  config: TClipWizardConfigResponse;
  index: number;
  aspectRatio?: '9:16' | '4:5' | '1:1' | '16:9';
  hasPicture: boolean;
  onChange: (image: Picture | null) => void;
  onPreview: (url: string | undefined) => void;
}) {
  const localize = useLocalize();
  const searchMutation = useStockSearchClipWizardMutation();
  const pickMutation = useStockPickClipWizardMutation();
  const uploadMutation = useUploadVideoClipWizardMutation();
  const [prompts, setPrompts] = useAtom(clipWizardSceneImagePromptAtom);
  const [allHits, setAllHits] = useAtom(clipWizardFootageHitsAtom);
  const [allProgress, setAllProgress] = useAtom(clipWizardFootageProgressAtom);
  const [error, setError] = useState<TClipWizardErrorCode | null>(null);
  const [tooBig, setTooBig] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const searchOn = footageSearchOffered(config);
  const uploadOn = footageUploadOffered(config);
  const prompt = prompts[index] ?? '';
  const hits = allHits[index] ?? [];
  const progress = allProgress[index];
  const uploading = progress != null;
  const busy = searchMutation.isLoading || pickMutation.isLoading || uploading;
  const maxMb = config.uploads?.maxUploadMb ?? 0;

  const setProgress = (value: number | undefined) =>
    setAllProgress((all) => {
      if (value == null) {
        const { [index]: _drop, ...rest } = all;
        return rest;
      }
      return { ...all, [index]: value };
    });

  const search = () => {
    const text = prompt.trim();
    if (!text || busy) {
      return;
    }
    setError(null);
    setAllHits((all) => ({ ...all, [index]: [] }));
    searchMutation.mutate(
      { query: text, media: 'video', ...(aspectRatio ? { aspectRatio } : {}) },
      {
        onSuccess: (result) => setAllHits((all) => ({ ...all, [index]: result.results })),
        onError: (err) => setError(clipWizardErrorCode(err)),
      },
    );
  };

  const choose = (hit: TClipWizardStockSearchHit) => {
    if (busy) {
      return;
    }
    setError(null);
    pickMutation.mutate(
      {
        query: hit.query,
        id: hit.id,
        provider: hit.provider,
        ...(hit.sourceIndex != null ? { sourceIndex: hit.sourceIndex } : {}),
        media: 'video',
        ...(aspectRatio ? { aspectRatio } : {}),
      },
      {
        onSuccess: (result) => {
          onPreview(`data:${hit.thumbMime};base64,${hit.thumbBase64}`);
          const credit = result.credit ? { credit: result.credit } : {};
          onChange(
            result.assetId
              ? { source: 'assetRef', asset_id: result.assetId, ...credit }
              : { source: 'file', file_id: result.fileId, ...credit },
          );
        },
        onError: (err) => setError(clipWizardErrorCode(err)),
      },
    );
  };

  const upload = (file: File | undefined) => {
    if (!file || busy) {
      return;
    }
    setError(null);
    setTooBig(false);
    if (maxMb > 0 && file.size > maxMb * 1024 * 1024) {
      setTooBig(true);
      return;
    }
    setProgress(0);
    uploadMutation.mutate(
      { file, onProgress: (percent) => setProgress(percent) },
      {
        onSuccess: (result) => {
          setProgress(undefined);
          onPreview(undefined);
          onChange({ source: 'assetRef', asset_id: result.assetId });
        },
        onError: (err) => {
          setProgress(undefined);
          setError(clipWizardErrorCode(err));
        },
      },
    );
  };

  const none = () => {
    setError(null);
    onPreview(undefined);
    onChange(null);
  };

  return (
    <div className="flex flex-col gap-2" data-testid={`clipwizard-footage-${index}`}>
      {searchOn ? (
        <>
          <label className="flex flex-col gap-1 text-sm">
            {localize('com_clipwizard_footage_query')}
            <Textarea
              value={prompt}
              rows={2}
              maxLength={80}
              placeholder={localize('com_clipwizard_footage_placeholder')}
              onChange={(event) =>
                setPrompts((all) => ({ ...all, [index]: event.target.value.slice(0, 80) }))
              }
            />
          </label>
          <p className="text-text-secondary text-xs">{localize('com_clipwizard_footage_hint')}</p>
          <div>
            <Button
              size="sm"
              variant="outline"
              disabled={busy || !prompt.trim()}
              onClick={search}
              data-testid={`clipwizard-footage-search-${index}`}
            >
              {searchMutation.isLoading ? <Spinner className="size-4" /> : null}
              {localize('com_clipwizard_footage_search')}
            </Button>
          </div>
          {searchMutation.isSuccess && hits.length === 0 ? (
            <p
              className="text-text-secondary text-xs"
              data-testid={`clipwizard-footage-empty-${index}`}
            >
              {localize('com_clipwizard_footage_empty')}
            </p>
          ) : null}
          {hits.length > 0 ? (
            <ul
              className="grid grid-cols-2 gap-2 sm:grid-cols-3"
              data-testid={`clipwizard-footage-results-${index}`}
            >
              {hits.map((hit) => (
                <li
                  key={`${hit.provider}-${hit.id}`}
                  className="border-border-light flex flex-col gap-1 rounded-lg border p-1.5"
                >
                  <img
                    src={`data:${hit.thumbMime};base64,${hit.thumbBase64}`}
                    alt={hit.creditText}
                    className="aspect-video w-full rounded-md object-cover"
                  />
                  <span
                    className="text-text-secondary text-xs"
                    data-testid={`clipwizard-footage-credit-${index}-${hit.id}`}
                  >
                    {hit.creditText}
                  </span>
                  <span
                    className="text-text-secondary text-xs"
                    data-testid={`clipwizard-footage-licence-${index}-${hit.id}`}
                  >
                    {localize('com_clipwizard_footage_licence', {
                      0: hit.licence ?? hit.provider,
                    })}
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => choose(hit)}
                    aria-label={localize('com_clipwizard_footage_choose_aria', {
                      0: hit.creditText,
                    })}
                    data-testid={`clipwizard-footage-hit-${index}-${hit.id}`}
                  >
                    {pickMutation.isLoading ? (
                      <Spinner className="size-4" />
                    ) : (
                      <Film className="size-4" aria-hidden="true" />
                    )}
                    {localize('com_clipwizard_footage_choose')}
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      ) : null}
      {uploadOn ? (
        <div className="flex flex-col gap-1">
          <input
            ref={input}
            type="file"
            accept="video/*"
            className="sr-only"
            tabIndex={-1}
            data-testid={`clipwizard-footage-file-${index}`}
            onChange={(event) => {
              upload(event.target.files?.[0]);
              event.target.value = '';
            }}
          />
          <div>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => input.current?.click()}
              data-testid={`clipwizard-footage-upload-${index}`}
            >
              <Upload className="size-4" aria-hidden="true" />
              {localize('com_clipwizard_footage_upload')}
            </Button>
          </div>
          <p className="text-text-secondary text-xs">
            {localize('com_clipwizard_footage_upload_hint', {
              0: maxMb,
              1: config.uploads?.maxSeconds ?? 0,
            })}
          </p>
          {uploading ? (
            <div
              className="flex flex-col gap-1"
              data-testid={`clipwizard-footage-progress-${index}`}
            >
              <progress
                className="w-full"
                max={100}
                value={progress}
                aria-label={localize('com_clipwizard_footage_progress')}
              />
              <span className="text-text-secondary text-xs" role="status">
                {progress >= 100
                  ? localize('com_clipwizard_footage_converting')
                  : localize('com_clipwizard_footage_uploading', { 0: progress })}
              </span>
            </div>
          ) : null}
          {tooBig ? (
            <p role="alert" className="text-text-destructive text-xs">
              {localize('com_clipwizard_footage_too_big', { 0: maxMb })}
            </p>
          ) : null}
        </div>
      ) : null}
      {hasPicture ? (
        <div>
          <Button
            size="sm"
            variant="outline"
            disabled={uploading}
            onClick={none}
            data-testid={`clipwizard-footage-none-${index}`}
          >
            {localize('com_clipwizard_footage_none')}
          </Button>
        </div>
      ) : null}
      {error ? <Notice code={error} /> : null}
    </div>
  );
}
