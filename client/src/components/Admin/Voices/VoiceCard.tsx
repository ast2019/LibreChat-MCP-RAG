import { useState } from 'react';
import { useAtom } from 'jotai';
import { STUDIO_FEMALE_BASE_VOICES } from 'librechat-data-provider';
import { Button, Input, Label, Spinner, useToastContext } from '@librechat/client';
import type {
  TStudioVoice,
  TStudioVoiceRoute,
  TStudioVoiceUpdate,
  TStudioVoiceRouteInfo,
} from 'librechat-data-provider';
import type { TStudioBaseVoice } from 'librechat-data-provider';
import type { TranslationKeys } from '~/hooks';
import {
  useAdminBuildVoiceMutation,
  useAdminDeleteVoiceMutation,
  useAdminPublishVoiceMutation,
  useAdminUpdateVoiceMutation,
  useAdminChooseVoiceRouteMutation,
} from '~/data-provider';
import {
  AgeField,
  ToneField,
  GenderField,
  BaseVoiceField,
  useAgeLabel,
  useToneLabel,
  useGenderLabel,
  useBaseVoiceLabel,
} from './fields';
import { routeErrorKey, voiceErrorKey } from './errors';
import { editingVoiceIdAtom } from './atoms';
import DeleteDialog from './DeleteDialog';
import AudioSample from './AudioSample';
import { useLocalize } from '~/hooks';
import { cn } from '~/utils';

const ALL_ROUTES: TStudioVoiceRoute[] = ['a', 'b'];

const ROUTE_NAME_KEYS: Record<TStudioVoiceRoute, TranslationKeys> = {
  a: 'com_admin_voices_route_a',
  b: 'com_admin_voices_route_b',
};

const ROUTE_DESC_KEYS: Record<TStudioVoiceRoute, TranslationKeys> = {
  a: 'com_admin_voices_route_a_desc',
  b: 'com_admin_voices_route_b_desc',
};

const STATE_KEYS: Record<TStudioVoiceRouteInfo['state'], TranslationKeys> = {
  idle: 'com_admin_voices_state_idle',
  building: 'com_admin_voices_state_building',
  ready: 'com_admin_voices_state_ready',
  failed: 'com_admin_voices_state_failed',
};

const STATE_CLASSES: Record<TStudioVoiceRouteInfo['state'], string> = {
  idle: 'bg-surface-secondary text-text-secondary',
  building: 'bg-status-info-subtle text-status-info',
  ready: 'bg-status-success-subtle text-status-success',
  failed: 'bg-status-error-subtle text-text-destructive',
};

function Badge({ state }: { state: TStudioVoiceRouteInfo['state'] }) {
  const localize = useLocalize();
  return (
    <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', STATE_CLASSES[state])}>
      {localize(STATE_KEYS[state])}
    </span>
  );
}

function EditForm({ voice, onDone }: { voice: TStudioVoice; onDone: () => void }) {
  const localize = useLocalize();
  const { showToast } = useToastContext();
  const update = useAdminUpdateVoiceMutation();
  const [form, setForm] = useState({
    label: voice.label,
    gender: voice.gender,
    tone: voice.tone ?? '',
    age: voice.age ?? '',
    baseVoice: voice.baseVoice ?? '',
  });
  const id = `voice-edit-${voice.id}`;

  const save = () => {
    const patch: TStudioVoiceUpdate = {
      label: form.label.trim(),
      gender: form.gender,
      ...(form.tone ? { tone: form.tone } : {}),
      ...(form.age ? { age: form.age as TStudioVoiceUpdate['age'] } : {}),
      /** Only sent when it changed; empty goes back to the base voice picked by gender */
      ...(form.baseVoice !== (voice.baseVoice ?? '')
        ? { baseVoice: form.baseVoice ? (form.baseVoice as TStudioBaseVoice) : null }
        : {}),
    };
    update.mutate(
      { id: voice.id, update: patch },
      {
        onSuccess: () => {
          showToast({ status: 'success', message: localize('com_admin_voices_saved') });
          onDone();
        },
        onError: (error) => showToast({ status: 'error', message: localize(voiceErrorKey(error)) }),
      },
    );
  };

  return (
    <div className="space-y-3" data-testid={`voice-edit-${voice.id}`}>
      <div className="space-y-1">
        <Label htmlFor={`${id}-label`}>{localize('com_admin_voices_label')}</Label>
        <Input
          id={`${id}-label`}
          value={form.label}
          maxLength={60}
          onChange={(event) => setForm({ ...form, label: event.target.value })}
        />
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <GenderField
          idPrefix={id}
          value={form.gender}
          onChange={(value) => setForm({ ...form, gender: value as typeof form.gender })}
        />
        <ToneField
          idPrefix={id}
          value={form.tone}
          onChange={(tone) => setForm({ ...form, tone })}
        />
        <AgeField idPrefix={id} value={form.age} onChange={(age) => setForm({ ...form, age })} />
        {voice.lang === 'fa' && (
          <BaseVoiceField
            idPrefix={id}
            value={form.baseVoice}
            onChange={(baseVoice) => setForm({ ...form, baseVoice })}
          />
        )}
      </div>
      {form.baseVoice !== (voice.baseVoice ?? '') && (
        <p className="text-text-secondary text-xs">
          {localize('com_admin_voices_base_voice_rebuild_hint')}
        </p>
      )}
      <div className="flex gap-2">
        <Button onClick={save} disabled={update.isLoading || form.label.trim() === ''}>
          {update.isLoading ? <Spinner className="size-4" /> : localize('com_ui_save')}
        </Button>
        <Button variant="outline" onClick={onDone} disabled={update.isLoading}>
          {localize('com_ui_cancel')}
        </Button>
      </div>
    </div>
  );
}

/**
 * One studio voice: its status per offered route, the samples side by side, the choice and
 * publishing. A route the server does not offer is not shown at all, not even an old failure.
 * With a single route there is nothing to choose: publishing picks that route first.
 */
export default function VoiceCard({
  voice,
  routes = ALL_ROUTES,
  appVersion,
}: {
  voice: TStudioVoice;
  /** The routes the server offers */
  routes?: readonly TStudioVoiceRoute[];
  /** The running app version: an automatic rebuild of this version is pointed out */
  appVersion?: string;
}) {
  const localize = useLocalize();
  const { showToast } = useToastContext();
  const toneLabel = useToneLabel();
  const genderLabel = useGenderLabel();
  const ageLabel = useAgeLabel();
  const baseVoiceLabel = useBaseVoiceLabel();
  const [editingId, setEditingId] = useAtom(editingVoiceIdAtom);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const build = useAdminBuildVoiceMutation();
  const choose = useAdminChooseVoiceRouteMutation();
  const publish = useAdminPublishVoiceMutation();
  const remove = useAdminDeleteVoiceMutation();
  const [error, setError] = useState<TranslationKeys | null>(null);

  const shown = ALL_ROUTES.filter((route) => routes.includes(route));
  const single = shown.length === 1 ? shown[0] : null;
  const isReady = (route: TStudioVoiceRoute) =>
    voice.routes[route].state === 'ready' && voice.routes[route].hasSample;
  const chosen = voice.chosenRoute;
  const canPublish =
    single != null ? isReady(single) : chosen != null && voice.routes[chosen].hasSample;
  const busy = build.isLoading || choose.isLoading || publish.isLoading;
  const editing = editingId === voice.id;
  const heading = `voice-${voice.id}-title`;
  const details = [
    localize(voice.lang === 'fa' ? 'com_admin_voices_lang_fa' : 'com_admin_voices_lang_en'),
    genderLabel(voice.gender),
    toneLabel(voice.tone),
    ageLabel(voice.age),
    localize('com_admin_voices_duration', { 0: Math.round(voice.recording.durationSec) }),
  ].filter(Boolean);

  const onError = (err: unknown) => setError(voiceErrorKey(err));
  const run = <T,>(mutate: (vars: T, options: { onError: typeof onError }) => void, vars: T) => {
    setError(null);
    mutate(vars, { onError });
  };
  const togglePublish = () => {
    if (voice.published || single == null || chosen === single) {
      run(publish.mutate, { id: voice.id, publish: !voice.published });
      return;
    }
    setError(null);
    choose.mutate(
      { id: voice.id, route: single },
      { onSuccess: () => publish.mutate({ id: voice.id, publish: true }, { onError }), onError },
    );
  };

  return (
    <li
      className="border-border-light space-y-4 rounded-lg border p-4"
      aria-labelledby={heading}
      data-testid={`voice-card-${voice.id}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <h4 id={heading} className="text-text-primary flex-1 text-base font-semibold">
          {voice.label}
        </h4>
        <span
          className={cn(
            'rounded-full px-2 py-0.5 text-xs font-medium',
            voice.published
              ? 'bg-status-success-subtle text-status-success'
              : 'bg-surface-secondary text-text-secondary',
          )}
        >
          {localize(
            voice.published ? 'com_admin_voices_published' : 'com_admin_voices_unpublished',
          )}
        </span>
      </div>
      <p className="text-text-secondary text-sm">{details.join(' · ')}</p>

      <div className="space-y-1">
        <span className="text-text-secondary block text-sm">
          {localize('com_admin_voices_original')}
        </span>
        <AudioSample
          id={voice.id}
          kind="original"
          revision={voice.recording.sha256}
          label={localize('com_admin_voices_original')}
          enabled
        />
      </div>

      <fieldset className="space-y-3" disabled={busy}>
        <legend className="text-text-primary mb-2 text-sm font-medium">
          {localize(single != null ? 'com_admin_voices_sample_title' : 'com_admin_voices_choose')}
        </legend>
        <div className={cn('grid gap-3', single == null && 'md:grid-cols-2')}>
          {shown.map((route) => {
            const info = voice.routes[route];
            const ready = isReady(route);
            const name = localize(ROUTE_NAME_KEYS[route]);
            return (
              <div
                key={route}
                className={cn(
                  'border-border-light space-y-2 rounded-lg border p-3',
                  chosen === route && 'border-border-heavy bg-surface-secondary',
                )}
                data-testid={`voice-route-${voice.id}-${route}`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  {single != null ? (
                    <span className="text-text-primary flex-1 text-sm font-medium">{name}</span>
                  ) : (
                    <label className="flex flex-1 items-center gap-2">
                      <input
                        type="radio"
                        name={`route-${voice.id}`}
                        checked={chosen === route}
                        disabled={!ready}
                        onChange={() => run(choose.mutate, { id: voice.id, route })}
                      />
                      <span className="text-text-primary text-sm font-medium">{name}</span>
                    </label>
                  )}
                  <Badge state={info.state} />
                </div>
                <p className="text-text-secondary text-xs">{localize(ROUTE_DESC_KEYS[route])}</p>
                {route === 'b' && info.baseVoice != null && (
                  <p className="text-text-secondary text-xs" data-testid={`voice-base-${voice.id}`}>
                    {localize('com_admin_voices_base_voice_used', {
                      0: baseVoiceLabel(info.baseVoice),
                    })}
                  </p>
                )}
                {route === 'b' &&
                  info.baseVoice != null &&
                  voice.gender === 'female' &&
                  !STUDIO_FEMALE_BASE_VOICES.includes(info.baseVoice) && (
                    <p
                      className="text-text-secondary text-xs"
                      data-testid={`voice-base-note-${voice.id}`}
                    >
                      {localize('com_admin_voices_base_voice_female_note')}
                    </p>
                  )}
                {route === 'b' &&
                  info.autoRebuiltFor != null &&
                  info.autoRebuiltFor === appVersion && (
                    <p
                      className="text-text-secondary text-xs"
                      data-testid={`voice-auto-${voice.id}`}
                    >
                      {localize('com_admin_voices_auto_rebuilt', { 0: info.autoRebuiltFor })}
                    </p>
                  )}
                {info.state === 'failed' && (
                  <p role="alert" className="text-text-destructive text-xs">
                    {localize(routeErrorKey(info.errorCode, single != null))}
                  </p>
                )}
                {info.state === 'building' && (
                  <p role="status" className="text-text-secondary flex items-center gap-2 text-xs">
                    <Spinner className="size-3" />
                    {localize('com_admin_voices_building')}
                  </p>
                )}
                <AudioSample
                  id={voice.id}
                  kind={route}
                  revision={`${voice.recording.sha256}-${voice.updatedAt ?? ''}`}
                  label={localize('com_admin_voices_sample_label', { 0: name })}
                  enabled={info.hasSample}
                />
                {(info.state === 'failed' || info.state === 'idle') &&
                  !(voice.published && voice.chosenRoute === route) && (
                    <Button
                      size="compact"
                      variant="outline"
                      onClick={() => run(build.mutate, { id: voice.id, routes: [route] })}
                    >
                      {localize(
                        info.state === 'failed'
                          ? 'com_admin_voices_retry'
                          : 'com_admin_voices_build',
                      )}
                    </Button>
                  )}
              </div>
            );
          })}
        </div>
      </fieldset>

      {error != null && (
        <p role="alert" className="text-text-destructive text-sm">
          {localize(error)}
        </p>
      )}
      {!voice.published && !canPublish && (
        <p className="text-text-secondary text-xs">
          {localize(
            single != null
              ? 'com_admin_voices_publish_hint_single'
              : 'com_admin_voices_publish_hint',
          )}
        </p>
      )}

      {editing && <EditForm voice={voice} onDone={() => setEditingId(null)} />}

      <div className="flex flex-wrap gap-2">
        <Button
          onClick={togglePublish}
          disabled={busy || (!voice.published && !canPublish)}
          aria-busy={publish.isLoading}
        >
          {localize(voice.published ? 'com_admin_voices_unpublish' : 'com_admin_voices_publish')}
        </Button>
        {!editing && (
          <Button variant="outline" onClick={() => setEditingId(voice.id)}>
            {localize('com_admin_voices_edit')}
          </Button>
        )}
        <Button variant="destructive" onClick={() => setConfirmDelete(true)}>
          {localize('com_ui_delete')}
        </Button>
      </div>

      <DeleteDialog
        label={voice.label}
        cloud={routes.includes('a')}
        open={confirmDelete}
        busy={remove.isLoading}
        onClose={() => setConfirmDelete(false)}
        onConfirm={() =>
          remove.mutate(voice.id, {
            onSuccess: () => {
              setConfirmDelete(false);
              showToast({ status: 'success', message: localize('com_admin_voices_deleted') });
            },
            onError: (err) => {
              setConfirmDelete(false);
              setError(voiceErrorKey(err));
            },
          })
        }
      />
    </li>
  );
}
