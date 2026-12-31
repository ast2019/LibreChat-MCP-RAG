import { useCallback, useMemo, useRef, useState } from 'react';
import { useAtom } from 'jotai';
import { QueryKeys } from 'librechat-data-provider';
import { useQueryClient } from '@tanstack/react-query';
import type { THermesStreamEvent } from 'librechat-data-provider';
import { HermesChatError, sendHermesMessage } from '~/data-provider';
import { createStorageAtom } from '~/store/jotai-utils';

export type HermesTurn = {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  /** Tool names Hermes used for this answer, in order */
  tools?: string[];
  /** A refusal or a failure of this answer */
  error?: string;
};

/** Turns kept in this browser; Hermes itself remembers the conversation on the server. */
const MAX_TURNS = 100;

const atoms = new Map<string, ReturnType<typeof createStorageAtom<HermesTurn[]>>>();

/** One transcript per signed-in user, so a shared browser never shows another user's chat. */
function transcriptAtom(userId: string) {
  let atom = atoms.get(userId);
  if (!atom) {
    atom = createStorageAtom<HermesTurn[]>(`hermesTranscript:${userId}`, []);
    atoms.set(userId, atom);
  }
  return atom;
}

const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/**
 * The user's conversation with their Hermes: the transcript (kept in this browser), sending a
 * message with the answer streamed in, stopping the answer, and clearing the transcript.
 */
export default function useHermesChat(userId: string, token: string | undefined) {
  const atom = useMemo(() => transcriptAtom(userId), [userId]);
  const [turns, setTurns] = useAtom(atom);
  const [sending, setSending] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const queryClient = useQueryClient();

  const updateLast = useCallback(
    (update: (turn: HermesTurn) => HermesTurn) =>
      setTurns((current) => {
        const last = current[current.length - 1];
        if (!last || last.role !== 'assistant') {
          return current;
        }
        return [...current.slice(0, -1), update(last)];
      }),
    [setTurns],
  );

  const send = useCallback(
    async (text: string) => {
      const message = text.trim();
      if (!message || sending) {
        return;
      }
      setSending(true);
      const controller = new AbortController();
      abortRef.current = controller;
      setTurns((current) =>
        [
          ...current,
          { id: newId(), role: 'user' as const, text: message },
          { id: newId(), role: 'assistant' as const, text: '', tools: [] },
        ].slice(-MAX_TURNS),
      );
      const onEvent = (event: THermesStreamEvent) => {
        if (event.type === 'delta') {
          updateLast((turn) => ({ ...turn, text: turn.text + event.text }));
        } else if (event.type === 'tool') {
          updateLast((turn) => ({ ...turn, tools: [...(turn.tools ?? []), event.name] }));
        } else if (event.type === 'error') {
          updateLast((turn) => ({ ...turn, error: event.code }));
        }
      };
      try {
        await sendHermesMessage(message, token, onEvent, controller.signal);
      } catch (error) {
        if (!controller.signal.aborted) {
          const code = error instanceof HermesChatError ? error.code : 'unavailable';
          updateLast((turn) => ({ ...turn, error: code }));
        }
      } finally {
        abortRef.current = null;
        setSending(false);
        queryClient.invalidateQueries([QueryKeys.hermesStatus]);
      }
    },
    [queryClient, sending, setTurns, token, updateLast],
  );

  const cancel = useCallback(() => abortRef.current?.abort(), []);
  const clear = useCallback(() => setTurns([]), [setTurns]);

  return { turns, sending, send, cancel, clear };
}
