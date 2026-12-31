import { useRef, useState } from 'react';
import { useAtom } from 'jotai';
import { Button, Input, Label, Spinner, useToastContext } from '@librechat/client';
import type { TStudioVoiceListResponse } from 'librechat-data-provider';
import type { FormEvent } from 'react';
import { AgeField, BaseVoiceField, GenderField, LangField, ToneField } from './fields';
import { useAdminCreateVoiceMutation } from '~/data-provider';
import { EMPTY_VOICE_DRAFT, voiceDraftAtom } from './atoms';
import { voiceErrorKey } from './errors';
import { useLocalize } from '~/hooks';

const ID = 'voice-upload';

/** Uploads one recording with its label, language, gender, tone and age. */
export default function UploadForm({ limits }: { limits: TStudioVoiceListResponse['limits'] }) {
  const localize = useLocalize();
  const { showToast } = useToastContext();
  const [draft, setDraft] = useAtom(voiceDraftAtom);
  const [file, setFile] = useState<File | null>(null);
  const [percent, setPercent] = useState(0);
  const [errorKey, setErrorKey] = useState<ReturnType<typeof voiceErrorKey> | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const create = useAdminCreateVoiceMutation(setPercent);
  const uploading = create.isLoading;

  const maxBytes = limits.maxUploadMb * 1024 * 1024;
  const tooLarge = file != null && file.size > maxBytes;
  const canSubmit = file != null && !tooLarge && draft.label.trim() !== '' && !uploading;
  const set = (patch: Partial<typeof draft>) => setDraft((current) => ({ ...current, ...patch }));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit || file == null) {
      return;
    }
    const body = new FormData();
    body.append('label', draft.label.trim());
    body.append('lang', draft.lang);
    body.append('gender', draft.gender);
    if (draft.tone) {
      body.append('tone', draft.tone);
    }
    if (draft.age) {
      body.append('age', draft.age);
    }
    if (draft.baseVoice && draft.lang === 'fa') {
      body.append('baseVoice', draft.baseVoice);
    }
    /** The file goes last so the server has every field before it starts reading the recording */
    body.append('file', file);
    setErrorKey(null);
    setPercent(0);
    create.mutate(body, {
      onSuccess: () => {
        showToast({ status: 'success', message: localize('com_admin_voices_upload_success') });
        setDraft(EMPTY_VOICE_DRAFT);
        setFile(null);
        if (fileInput.current) {
          fileInput.current.value = '';
        }
      },
      onError: (error) => setErrorKey(voiceErrorKey(error)),
    });
  };

  return (
    <form
      onSubmit={submit}
      aria-labelledby={`${ID}-title`}
      className="border-border-light space-y-4 rounded-lg border p-4"
      data-testid="voices-upload"
    >
      <h3 id={`${ID}-title`} className="text-text-primary text-base font-semibold">
        {localize('com_admin_voices_upload_title')}
      </h3>
      <fieldset disabled={uploading} className="space-y-4">
        <div className="space-y-1">
          <Label htmlFor={`${ID}-file`}>{localize('com_admin_voices_file')}</Label>
          <input
            id={`${ID}-file`}
            ref={fileInput}
            type="file"
            accept="audio/*,.wav,.mp3,.m4a,.ogg,.webm"
            onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            className="text-text-primary block w-full text-sm"
          />
          {tooLarge && (
            <p role="alert" className="text-text-destructive text-sm">
              {localize('com_admin_voices_file_too_large', { 0: limits.maxUploadMb })}
            </p>
          )}
        </div>
        <div className="space-y-1">
          <Label htmlFor={`${ID}-label`}>{localize('com_admin_voices_label')}</Label>
          <Input
            id={`${ID}-label`}
            value={draft.label}
            maxLength={60}
            onChange={(event) => set({ label: event.target.value })}
          />
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <LangField
            idPrefix={ID}
            value={draft.lang}
            onChange={(value) => set({ lang: value as typeof draft.lang })}
          />
          <GenderField
            idPrefix={ID}
            value={draft.gender}
            onChange={(value) => set({ gender: value as typeof draft.gender })}
          />
          <ToneField idPrefix={ID} value={draft.tone} onChange={(value) => set({ tone: value })} />
          <AgeField idPrefix={ID} value={draft.age} onChange={(value) => set({ age: value })} />
          {draft.lang === 'fa' && (
            <BaseVoiceField
              idPrefix={ID}
              value={draft.baseVoice}
              onChange={(value) => set({ baseVoice: value })}
            />
          )}
        </div>
      </fieldset>
      <p className="text-text-secondary text-xs">
        {localize('com_admin_voices_limits', {
          0: limits.maxUploadMb,
          1: limits.minSeconds,
          2: limits.maxSeconds,
        })}
      </p>
      {errorKey != null && (
        <p role="alert" className="text-text-destructive text-sm">
          {localize(errorKey)}
        </p>
      )}
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={!canSubmit} aria-busy={uploading}>
          {uploading && <Spinner className="size-4" />}
          {localize('com_admin_voices_upload')}
        </Button>
        {uploading && (
          <span role="status" className="text-text-secondary text-sm">
            {localize('com_admin_voices_uploading', { 0: percent })}
          </span>
        )}
      </div>
    </form>
  );
}
