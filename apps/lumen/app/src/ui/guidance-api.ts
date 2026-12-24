import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from '@tuturuuu/ui/sonner';
import type { Apply, Guidance, Undo } from '../guidance/types';
import type { FinderModel } from '../review/types';
import { api } from './api';
import { useOpenChat } from './chat-api';
import { useDates } from './components/date-text';
import { useI18n } from './i18n';
import { putBack } from './lib/put-back';
import { useEffect, useState } from 'react';
import { useMindChanged } from './mind-api';

const path = (id: string) => `/api/records/${id}/guidance`;

/** Under 'related', which every change to records and links reads again. */
export const guidanceQuery = (id: string) => queryOptions({
  queryKey: ['related', 'guidance', id],
  queryFn: () => api<Guidance>(path(id)),
  // While a model reads the record, its answer is looked for until it is there.
  refetchInterval: ({ state }) => state.data?.ai?.working ? 1_200 : false,
});

const UNDO_MS = 10_000;
const DWELL_MS = 1_500;

/** What a record's guidance offers, and every answer to it. Each accepted or dismissed item can be taken back. */
export function useGuidance(id: string) {
  const { t, language, errorMessage } = useI18n();
  const dates = useDates();
  const client = useQueryClient();
  const changed = useMindChanged();
  const chat = useOpenChat();
  const query = useQuery(guidanceQuery(id));
  // Goes up with every answer of the person, so what follows from it may show at once.
  const [answers, setAnswers] = useState(0);
  const onMutate = () => setAnswers((n) => n + 1);
  const generate = useMutation({
    mutationFn: ({ to, model: { provider, model, place }, auto, own }: { to: string; model: FinderModel; auto?: boolean; own?: boolean }) =>
      api(`${path(to)}/generate`, { method: 'POST', body: { provider, model, place, locale: language, auto, own } }),
    onSettled: (_, __, { to }) => client.invalidateQueries({ queryKey: guidanceQuery(to).queryKey }),
  });
  // Only with background AI on, and only for a record that stays open a moment. The server checks both again.
  const ai = query.data?.ai;
  const auto = ai?.auto ? ai.model : null;
  const { mutate } = generate;
  const which = auto && `${auto.provider}\n${auto.model}`;
  useEffect(() => {
    if (!auto) return;
    const timer = setTimeout(() => mutate({ to: id, model: auto, auto: true }), DWELL_MS);
    return () => clearTimeout(timer);
    // The model is compared by name, as every answer from the server is a new object.
  }, [id, which, mutate]);
  const here = generate.variables?.to === id && !generate.variables.auto;
  const failed = (error: unknown) => { toast.error(errorMessage(error)); };
  const undo = useMutation({
    mutationFn: (body: Undo) => putBack(t, `${path(id)}/undo`, body),
    onSuccess: () => toast.success(t('mind.undone')),
    onMutate, onError: failed, onSettled: changed,
  });
  const apply = useMutation({
    mutationFn: ({ body }: { body: Apply; done: string }) => api<{ undo: Undo | null; next?: string | null }>(`${path(id)}/apply`, { method: 'POST', body }),
    onSuccess: ({ undo: back, next }, { done }) => toast.success(next ? t('repeat.doneNext', { when: dates.full(next) }) : done, back ? { duration: UNDO_MS, action: { label: t('app.undo'), onClick: () => undo.mutate(back) } } : undefined),
    onMutate, onError: failed, onSettled: changed,
  });
  const dismiss = useMutation({
    mutationFn: ({ keys, restore }: { keys: string[]; restore?: boolean; good?: boolean }) => api(`${path(id)}/dismiss`, { method: 'POST', body: { keys, restore } }),
    onSuccess: (_, { keys, restore, good }) => {
      if (!restore) toast(t(good ? 'insight.dismissed' : 'guidance.dismissed'), { duration: UNDO_MS, action: { label: t('app.undo'), onClick: () => dismiss.mutate({ keys, restore: true }) } });
    },
    onMutate, onError: failed, onSettled: changed,
  });
  return {
    /** `own` is a model picked for this time only. */
    suggest: (model: FinderModel, own: boolean) => mutate({ to: id, model, own: own || undefined }),
    /** The model a request is being started with. */
    asking: generate.isPending && here ? generate.variables.model : null,
    /** Why a request could not be started. One that started and failed is on the record itself. */
    refused: generate.isError && here ? { error: generate.error, model: generate.variables.model } : null,
    query, busy: apply.isPending || dismiss.isPending || undo.isPending,
    apply: (body: Apply, done: string) => apply.mutate({ body, done }),
    dismiss: (key: string) => dismiss.mutate({ keys: [key] }),
    /** Not shown again, whatever changes. */
    dismissForGood: (key: string) => dismiss.mutate({ keys: [key], good: true }),
    restore: (keys: string[]) => dismiss.mutate({ keys, restore: true }),
    answers,
    /** Opens Ask about this record and what it links to. The person still sends the question. */
    ask: (question: string) => void chat({ kind: 'records', ids: query.data?.ids ?? [id] }, undefined, question).catch(failed),
  };
}
/** Skips or moves one day of a repeating record, from outside its page. */
export function useRepeatDay() {
  const { t, errorMessage } = useI18n();
  const changed = useMindChanged();
  const failed = (error: unknown) => { toast.error(errorMessage(error)); };
  const undo = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Undo }) => putBack(t, `${path(id)}/undo`, body),
    onSuccess: () => toast.success(t('mind.undone')), onError: failed, onSettled: changed,
  });
  return useMutation({
    mutationFn: ({ id, at, to }: { id: string; at: string; to?: string }) =>
      api<{ undo: Undo | null }>(`${path(id)}/apply`, { method: 'POST', body: { do: 'repeat', record: id, act: to ? 'move' : 'skip', at, to } satisfies Apply }),
    onSuccess: ({ undo: back }, { id, to }) => toast.success(t(to ? 'repeat.moved' : 'repeat.skipped'), back ? { duration: UNDO_MS, action: { label: t('app.undo'), onClick: () => undo.mutate({ id, body: back }) } } : undefined),
    onError: failed, onSettled: changed,
  });
}
export type GuidanceActions = ReturnType<typeof useGuidance>;
