import { useState } from 'react';
import { Button, OGDialog, OGDialogTemplate, Spinner } from '@librechat/client';
import type { THermesStatus } from 'librechat-data-provider';
import type { TranslationKeys } from '~/hooks/useLocalize';
import type { HermesTurn } from './useHermesChat';
import {
  useHermesStatusQuery,
  useStopHermesMutation,
  useResetHermesMutation,
  useStartHermesMutation,
} from '~/data-provider';
import { canUseHermes, hermesErrorKey, hermesToolKey } from './labels';
import ExperimentalBadge from '~/components/ui/ExperimentalBadge';
import { useAuthContext, useLocalize } from '~/hooks';
import { useGetStartupConfig } from '~/data-provider';
import useHermesChat from './useHermesChat';

const STATE_KEYS: Record<THermesStatus['state'], TranslationKeys> = {
  stopped: 'com_hermes_state_stopped',
  starting: 'com_hermes_state_starting',
  ready: 'com_hermes_state_ready',
  sleeping: 'com_hermes_state_sleeping',
  error: 'com_hermes_state_error',
};

function Turn({ turn, live }: { turn: HermesTurn; live: boolean }) {
  const localize = useLocalize();
  if (turn.role === 'user') {
    return (
      <div className="bg-surface-tertiary text-text-primary ms-auto max-w-[85%] rounded-2xl px-4 py-2 text-sm whitespace-pre-wrap">
        {turn.text}
      </div>
    );
  }
  const lastTool = turn.tools?.[turn.tools.length - 1];
  return (
    <div className="text-text-primary max-w-[95%] text-sm" aria-live={live ? 'polite' : undefined}>
      {turn.text ? <p className="leading-7 whitespace-pre-wrap">{turn.text}</p> : null}
      {live && lastTool ? (
        <p className="text-text-secondary mt-1 text-xs" data-testid="hermes-tool">
          {localize(hermesToolKey(lastTool))}
        </p>
      ) : null}
      {live && !turn.text && !turn.error ? (
        <span className="text-text-secondary inline-flex items-center gap-2 text-xs">
          <Spinner className="size-3" />
          {localize('com_hermes_thinking')}
        </span>
      ) : null}
      {turn.error ? (
        <p role="alert" className="text-text-destructive mt-1 text-xs">
          {localize(hermesErrorKey(turn.error))}
        </p>
      ) : null}
    </div>
  );
}

/**
 * The user's own Hermes Agent: its state, a chat whose answers stream in, and stopping or
 * erasing it. Hermes keeps its memory and skills on the server between visits; this browser
 * keeps the transcript.
 */
export default function HermesPage() {
  const localize = useLocalize();
  const { user, token } = useAuthContext();
  const { data: startupConfig } = useGetStartupConfig();
  const allowed = canUseHermes(startupConfig, user);
  const status = useHermesStatusQuery(allowed);
  const start = useStartHermesMutation();
  const stop = useStopHermesMutation();
  const reset = useResetHermesMutation();
  const chat = useHermesChat(user?.id ?? 'anonymous', token);
  const [draft, setDraft] = useState('');
  const [confirmReset, setConfirmReset] = useState(false);

  if (!allowed) {
    return (
      <main className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-4">
        <h1 className="text-xl font-semibold">{localize('com_hermes_title')}</h1>
        <p className="text-text-secondary text-sm" data-testid="hermes-not-allowed">
          {localize('com_hermes_not_allowed')}
        </p>
      </main>
    );
  }

  const state = start.isLoading ? 'starting' : status.data?.state;
  const startError = (start.error as { response?: { data?: { error?: string } } } | null)?.response
    ?.data?.error;
  const busy = start.isLoading || stop.isLoading || reset.isLoading;

  const submit = () => {
    if (!draft.trim() || chat.sending) {
      return;
    }
    const text = draft;
    setDraft('');
    void chat.send(text);
  };

  return (
    <main className="mx-auto flex h-full w-full max-w-3xl flex-col gap-3 p-4">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h1 className="text-xl font-semibold">{localize('com_hermes_title')}</h1>
          <ExperimentalBadge />
        </div>
        <div className="flex items-center gap-2">
          <span className="text-text-secondary text-xs" role="status" data-testid="hermes-state">
            {status.isLoading && !state ? (
              <Spinner className="size-3" />
            ) : (
              localize(STATE_KEYS[state ?? 'stopped'])
            )}
          </span>
          {state === 'ready' ? (
            <Button
              variant="outline"
              size="sm"
              disabled={busy || chat.sending}
              onClick={() => stop.mutate()}
            >
              {localize('com_hermes_stop')}
            </Button>
          ) : (
            <Button variant="outline" size="sm" disabled={busy} onClick={() => start.mutate()}>
              {localize('com_hermes_start')}
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            disabled={busy || chat.sending}
            onClick={() => setConfirmReset(true)}
          >
            {localize('com_hermes_reset')}
          </Button>
        </div>
      </header>

      <p className="text-text-secondary text-xs">
        {localize('com_hermes_intro', { 0: status.data?.idleMinutes ?? 15 })}
      </p>
      {startError ? (
        <p role="alert" className="text-text-destructive text-sm" data-testid="hermes-start-error">
          {localize(hermesErrorKey(startError))}
        </p>
      ) : null}
      {status.data?.state === 'error' && status.data.reason ? (
        <p role="alert" className="text-text-destructive text-sm">
          {localize(hermesErrorKey(status.data.reason))}
        </p>
      ) : null}

      <section
        className="border-border-light flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto rounded-xl border p-3"
        aria-label={localize('com_hermes_transcript')}
      >
        {chat.turns.length === 0 ? (
          <p className="text-text-secondary m-auto text-center text-sm">
            {localize('com_hermes_empty')}
          </p>
        ) : (
          chat.turns.map((turn, index) => (
            <Turn
              key={turn.id}
              turn={turn}
              live={chat.sending && index === chat.turns.length - 1}
            />
          ))
        )}
      </section>

      <form
        className="flex items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <label htmlFor="hermes-input" className="sr-only">
          {localize('com_hermes_input')}
        </label>
        <textarea
          id="hermes-input"
          dir="auto"
          rows={2}
          value={draft}
          maxLength={20_000}
          placeholder={localize('com_hermes_input')}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              submit();
            }
          }}
          className="border-border-medium bg-surface-primary text-text-primary flex-1 resize-none rounded-xl border px-3 py-2 text-sm"
        />
        {chat.sending ? (
          <Button type="button" variant="outline" onClick={chat.cancel}>
            {localize('com_hermes_cancel')}
          </Button>
        ) : (
          <Button type="submit" disabled={!draft.trim() || busy}>
            {localize('com_hermes_send')}
          </Button>
        )}
      </form>

      <OGDialog
        open={confirmReset}
        onOpenChange={(next) => !next && !reset.isLoading && setConfirmReset(false)}
      >
        <OGDialogTemplate
          title={localize('com_hermes_reset_title')}
          description={localize('com_hermes_reset_warning')}
          className="w-11/12 md:max-w-lg"
          showCloseButton={false}
          main={null}
          buttons={
            <Button
              variant="destructive"
              disabled={reset.isLoading}
              aria-busy={reset.isLoading}
              onClick={() =>
                reset.mutate(undefined, {
                  onSuccess: () => {
                    chat.clear();
                    setConfirmReset(false);
                  },
                })
              }
            >
              {reset.isLoading ? (
                <Spinner className="size-4" />
              ) : (
                localize('com_hermes_reset_confirm')
              )}
            </Button>
          }
        />
      </OGDialog>
    </main>
  );
}
