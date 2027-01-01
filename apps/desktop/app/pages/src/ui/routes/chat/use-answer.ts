import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ask,
  chatKeys,
  chatQuery,
  join,
  next,
  type Question,
  runningQuery,
  seenAnswer,
  stop,
} from './calls';
import { drafts } from './drafts';
import { look } from '../remembered/calls';
import { follow } from './follow';
import type { Running, SoFar } from './types';
import { VAL } from './val-models';

/** A question whose answer isn't in the chat yet. */
export interface Pending {
  /** Missing after the page was loaded again: then only the answer is known. */
  question?: string;
  /** The names of the files that go with it. */
  files?: string[];
  /** The message it is asked in the place of. */
  replace?: string;
  run?: string;
  far?: SoFar;
  /** How it ended, when it brought no answer. */
  failed?: string;
  first?: boolean;
  /** When it was sent. Missing after the page was loaded again. */
  at?: number;
}

/** What was asked since the page was loaded, by chat. It stays while another chat is open. */
const asked = new Map<
  string,
  Pick<Pending, 'question' | 'files' | 'replace' | 'failed' | 'at'> & { person: number }
>();
export const remember = (
  chat: string,
  question: string,
  replace?: string,
  files?: string[],
  at?: number
) =>
  asked.set(chat, {
    ...{ question, files, replace, at },
    person: drafts.person(),
  });

export function rememberUnknown(chat: string, question: string) {
  asked.set(chat, { question, person: drafts.person(), failed: 'unknown' });
}

export function unresolved(chat: string | undefined, person: number): Pending | undefined {
  const saved = chat ? asked.get(chat) : undefined;
  if (saved?.person === person && saved.failed === 'unknown')
    return { question: saved.question, failed: 'unknown', first: true };
}

export const awaitingReview = (pending?: Pending) => pending?.failed === 'unknown';

export function arrived(
  pending: Pending | undefined,
  before: readonly { id: string }[],
  now: readonly { id: string; question: string }[]
) {
  return now.some((turn) => turn.question === pending?.question &&
    (pending?.first || !before.some(({ id }) => id === turn.id)));
}

const codeOf = (error: unknown) =>
  error instanceof Error && 'code' in error
    ? String(error.code)
    : 'internal_error';

/** The answer of one chat: asks, follows it while this chat is open, and picks it up again after another one was. */
export function useAnswer(chat: string | undefined) {
  const client = useQueryClient();
  const [pending, setPending] = useState<Pending | undefined>(() => unresolved(chat, drafts.person()));
  const watching = useRef<AbortController>(undefined);

  const settle = useCallback(
    async (id: string, person: number) => {
      if (person !== drafts.person()) return;
      asked.delete(id);
      drafts.release(id, person);
      const query = { ...chatQuery(id), staleTime: 0 };
      // A read that began before the answer was there would still show the chat without it.
      if (client.isFetching({ queryKey: query.queryKey, exact: true })) {
        await client.fetchQuery(query).catch(() => {});
        if (person !== drafts.person()) return;
      }
      const { turns } = await client.fetchQuery(query);
      const last = turns.at(-1);
      // Nothing is learned from what was asked of Val.
      if (last && last.provider !== VAL && person === drafts.person())
        void look(client, id, last.id);
      void seenAnswer(id)
        .catch(() => {})
        .then(() => client.invalidateQueries({ queryKey: chatKeys.running }));
      void client.invalidateQueries({ queryKey: chatKeys.lists });
    },
    [client]
  );

  const watch = useCallback(
    async (id: string, run: string, joining: boolean) => {
      watching.current?.abort();
      const { signal } = (watching.current = new AbortController());
      const person = drafts.person();
      const saved = asked.get(id);
      setPending({ ...(saved?.person === person ? saved : {}), failed: undefined, run });
      try {
        if (joining) await join(id, run);
        const end = await follow(
          (after) => next(run, after),
          (far) => setPending((now) => ({ ...now, far })),
          signal
        );
        if (!end || signal.aborted) return;
        if (end.state === 'failed')
          return setPending((now) => ({
            ...now,
            run: undefined,
            failed: end.code ?? 'internal_error',
          }));
        await settle(id, person);
        if (!signal.aborted) setPending(undefined);
      } catch (error) {
        if (!signal.aborted)
          setPending((now) => ({
            ...now,
            run: undefined,
            failed: codeOf(error),
          }));
      }
    },
    [settle]
  );

  useEffect(() => {
    if (!chat) return;
    let left = false;
    const person = drafts.person();
    // An answer that began before this chat was opened, or before the page was loaded.
    void client
      .fetchQuery({ ...runningQuery, staleTime: 0 })
      .then(async (list: Running[]) => {
        const mine = list.find((item) => item.chat === chat);
        if (left || !mine || person !== drafts.person()) return;
        if (mine.state === 'done') {
          await settle(chat, person);
          if (!left && person === drafts.person()) setPending(undefined);
          return;
        }
        // This page was loaded again, and the question must not be lost.
        if (mine.question && !asked.has(chat))
          remember(chat, mine.question, mine.replace);
        return watch(chat, mine.run, true);
      })
      .catch(() => {});
    return () => {
      left = true;
      watching.current?.abort();
    };
  }, [chat, client, settle, watch]);

  /** Sends a question. Gives the code of a refusal, and then nothing was asked. */
  const send = useCallback(
    async (question: Question): Promise<string | undefined> => {
      const person = drafts.person();
      const files = question.files?.list.map(({ name }) => name);
      const at = Date.now();
      remember(question.chat, question.question, question.replace, files, at);
      setPending({
        question: question.question,
        files,
        replace: question.replace,
        at,
      });
      try {
        const { run } = await ask(question);
        if (person !== drafts.person()) return 'cancelled';
        void client.invalidateQueries({ queryKey: chatKeys.running });
        // Another chat may be open by now. It is followed again when this one is opened.
        if (question.chat === chat) void watch(question.chat, run, false);
        return undefined;
      } catch (error) {
        if (person !== drafts.person()) return 'cancelled';
        const code = codeOf(error);
        if (code !== 'unknown') asked.delete(question.chat);
        setPending(
          code === 'unknown' ? (now) => ({ ...now, failed: code }) : undefined
        );
        return code;
      }
    },
    [chat, client, watch]
  );

  const end = useCallback(() => {
    if (chat && pending?.run) void stop(chat, pending.run).catch(() => {});
  }, [chat, pending?.run]);

  const forget = useCallback(() => {
    if (chat) asked.delete(chat);
    setPending(undefined);
  }, [chat]);

  return { pending, send, stop: end, forget };
}
