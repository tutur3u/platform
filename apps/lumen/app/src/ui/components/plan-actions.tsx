import { Loading } from './loading';
import { queryOptions, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Check, LoaderCircle, Sparkles, Undo2 } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { useEffect, useId, useRef, useState } from 'react';
import type { ChatScope, ChatTurn } from '../../chat/types';
import { MAX_ATTEMPTS, type Plan } from '../../plans/types';
import { api, ApiError } from '../api';
import { chatQuery } from '../chat-api';
import { useI18n } from '../i18n';
import { collectionsQuery, metaQuery, useInvalidate } from '../queries';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';
import { type PlanAction, PlanEditor } from './plan-editor';
import { addedIn, UndoKept } from './undo-kept';
import { UsageCharge } from './usage-charge';

interface Selection {
  source: Plan['source'];
  provider: string;
  model: string;
  scope: ChatScope;
}

export type PlanTarget = Omit<Selection, 'source'>;

/** The draft made of one turn, if there is one. Read from the drafts of the whole chat. */
export const turnPlanQuery = (threadId: string, turnId: string) => queryOptions({
  queryKey: ['plans', threadId], staleTime: 15_000,
  queryFn: ({ signal }) => api<Plan[]>(`/api/plans/${threadId}`, { signal }),
  select: (plans) => plans.find((item) => item.turnId === turnId) ?? null,
});

/** Draft records, opened from the row under an answer. Nothing shows until then. */
export function PlanActions({ threadId, turn, onReply, target, open, setOpen }: {
  open: boolean;
  setOpen: (open: boolean) => void;
  target?: PlanTarget;
  threadId: string;
  turn: ChatTurn;
  onReply: (text: string) => void;
}) {
  const { t, language, errorMessage } = useI18n();
  const client = useQueryClient();
  const invalidate = useInvalidate();
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const endpoint = `/api/plans/${threadId}/turns/${turn.id}`;
  const queryKey = ['plans', threadId];
  const query = useQuery({
    ...turnPlanQuery(threadId, turn.id),
    refetchInterval: (current) => current.state.data?.some((item) => item.turnId === turn.id && item.status === 'planning')
      ? 3_000 : false,
  });
  const plan = query.data;
  const collections = useQuery({ ...collectionsQuery, enabled: !!plan?.draft });
  const refresh = () => void client.invalidateQueries({ queryKey });
  const update = (next: Plan) => client.setQueryData<Plan[]>(queryKey, (items = []) => [
    ...items.filter((item) => item.turnId !== turn.id), next,
  ]);
  const generate = useMutation({
    retry: false,
    mutationFn: (selection: Selection) => {
      const current = new AbortController();
      controller.current = current;
      return api<Plan>(`${endpoint}/generate`, {
        method: 'POST', signal: current.signal, body: { ...selection, turnRevision: turn.createdAt, previous: plan?.id ?? null, locale: language },
      });
    },
    onSuccess: update,
    onSettled: () => {
      controller.current = null;
      setOpen(false);
      refresh();
      void client.invalidateQueries({ queryKey: ['usage'] });
      void client.invalidateQueries({ queryKey: chatQuery(threadId).queryKey });
    },
  });
  const action = useMutation({
    retry: false,
    mutationFn: (body: PlanAction) =>
      api<Plan>(endpoint, { method: 'POST', body: { ...body, id: plan?.id, revision: plan?.revision } }),
    onSuccess: update,
    onSettled: (_, __, body) => {
      refresh();
      if (body.action === 'apply' || body.action === 'undo') {
        void invalidate();
        void client.invalidateQueries({ queryKey: ['relationships'] });
        void client.invalidateQueries({ queryKey: ['learning'] });
      }
    },
  });

  // An earlier failure is not about what is opened now.
  useEffect(() => { if (open) { generate.reset(); action.reset(); } }, [open]);

  if (!turn.answer.trim() || query.isPending) return null;
  const pending = generate.isPending || plan?.status === 'planning';
  const busy = action.isPending;
  const retry = !plan || ['cancelled', 'failed', 'clarify'].includes(plan.status);
  const error = action.error ?? generate.error ?? query.error;
  const added = plan?.status === 'applied' ? addedIn(action.error) : null;
  const start = (
    <Button type="button" size="sm" className="min-h-8 max-w-full whitespace-normal" variant="ghost" aria-expanded={open}
      onClick={() => setOpen(true)}>
      <Sparkles aria-hidden="true" />{t('plan.start')}
    </Button>
  );
  if (!open && !plan && !pending && !error) return null;
  return (
    <section aria-label={t('plan.start')} data-plan-status={pending ? 'planning' : plan?.status}
      className="mt-2 grid w-full min-w-0 max-w-xl gap-2 rounded-2xl border bg-muted/40 p-3 text-sm [overflow-wrap:anywhere]">
      {pending ? (
        <div className="flex flex-wrap items-center gap-2">
          <LoaderCircle className="size-4 motion-safe:animate-spin" aria-hidden="true" />
          <span role="status">{t('plan.planning')}</span>
          <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => {
            controller.current?.abort();
            if (plan?.status === 'planning') action.mutate({ action: 'cancel' });
          }}>{t('app.cancel')}</Button>
        </div>
      ) : (
        <>
          {plan && (
            <div className="flex flex-wrap items-center gap-x-2 text-muted-foreground text-xs">
              <span>{t(plan.source === 'answer' ? 'plan.answer' : 'plan.question')} · {plan.provider} / {plan.model}</span>
              <UsageCharge value={plan.usage} />
            </div>
          )}
          {plan?.status === 'failed' && <p role="alert">{errorMessage(new ApiError(plan.error ?? 'generation_failed'))}</p>}
          {plan?.status === 'cancelled' && <p role="status">{t('plan.cancelled')}</p>}
          {plan?.status === 'clarify' && (
            <div className="grid gap-2 justify-items-start">
              <p role="status">{plan.question ?? t('plan.ambiguous')}</p>
              <Button type="button" size="sm" variant="outline"
                onClick={() => onReply(t('plan.draft', { question: plan.question ?? t('plan.ambiguous') }))}>
                {t('plan.reply')}
              </Button>
            </div>
          )}
          {retry && !query.error && ((plan?.attempt ?? 0) >= MAX_ATTEMPTS
            ? <p>{t('error.plan_limit')}</p>
            : open ? <PlanSetup target={target} run={generate.mutate} close={() => setOpen(false)} />
              : <div>{start}</div>)}
          {plan?.draft && (plan.status === 'review' || plan.status === 'ready') && (
            collections.data ? <PlanEditor key={`${plan.id}:${plan.revision}`} plan={plan} collections={collections.data} busy={busy} act={action.mutate} />
              : collections.error ? <p role="status">{errorMessage(collections.error)}</p> : <Loading />
          )}
          {busy && action.variables?.action === 'apply' && <p role="status">{t('plan.applying')}</p>}
          {plan?.result && <Outcome plan={plan} busy={busy} undo={() => action.mutate({ action: 'undo' })} />}
          {plan?.result && added && <UndoKept entries={added} others={plan.result.records.length + plan.result.links.length > added.length} busy={busy} onKeep={(keep) => action.mutate({ action: 'undo', keep })} />}
        </>
      )}
      {error && !added && !(error instanceof ApiError && error.code === 'cancelled') && (
        <p role="alert" className="text-destructive">{errorMessage(error)}</p>
      )}
      {query.error && <Button type="button" size="sm" variant="outline" onClick={refresh}>{t('app.retry')}</Button>}
    </section>
  );
}

function PlanSetup({ target, run, close }: { target?: PlanTarget; run: (selection: Selection) => void; close: () => void }) {
  const { t } = useI18n();
  const from = useId();
  const [source, setSource] = useState<Plan['source']>('answer');
  const providers = useQuery({ ...metaQuery, enabled: false }).data?.providers;
  const provider = providers?.find((item) => item.id === target?.provider);
  const model = target?.model;
  return (
    <>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span id={from}>{t('plan.from')}</span>
        <Select value={source} onValueChange={(value) => setSource(value as Plan['source'])}>
          <SelectTrigger aria-labelledby={from} className="w-auto min-w-40 max-w-full"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="answer">{t('plan.answer')}</SelectItem>
            <SelectItem value="question">{t('plan.question')}</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <p className="text-muted-foreground text-xs">{provider && model
        ? t('plan.request', { model: `${provider.label} / ${model}` }) : t('error.cannot_answer')}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" disabled={!target || !model || !provider}
          onClick={() => target && run({ source, ...target })}>
          {t('plan.preview')}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={close}>{t('app.cancel')}</Button>
      </div>
    </>
  );
}

function Outcome({ plan, busy, undo }: { plan: Plan; busy: boolean; undo: () => void }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const { records, links, keptRecords = 0, keptLinks = 0 } = plan.result!;
  if (plan.status === 'undone') return (
    <p role="status">{t(keptRecords ? 'undoKept.partly' : 'plan.undone')}{keptRecords ? '.' : null} {keptRecords || keptLinks ? t('plan.kept', { records: keptRecords, links: keptLinks }) : null}</p>
  );
  return (
    <>
      <p role="status" className="flex items-center gap-1 font-semibold">
        <Check className="size-4 shrink-0" aria-hidden="true" />{t('plan.applied', { records: records.length, links: links.length })}
      </p>
      <div className="flex min-w-0 flex-wrap gap-1">
        {records.map(({ ref, id }) => {
          const row = plan.draft?.records.find((item) => item.ref === ref);
          if (!row) return null;
          const name = String(Object.values(row.data)[0] ?? t('records.untitled'));
          return <Button key={id} type="button" size="sm" variant="outline" className="min-w-0 max-w-full"
            aria-label={t('plan.open', { name })}
            onClick={() => void navigate({ to: '/c/$collectionId', params: { collectionId: row.collectionId }, search: { record: id } })}>
            <span className="truncate">{name}</span>
          </Button>;
        })}
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={undo}>
          <Undo2 aria-hidden="true" />{t('plan.undo')}
        </Button>
      </div>
    </>
  );
}
