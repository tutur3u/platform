import { plainText } from '../../domain/plain-text';
import { DateText } from './date-text';
import { Loading } from './loading';
import { DropdownMenuItem } from './single-line-menu';
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Brain, Check, Link2, LoaderCircle, MessageSquare, Sparkles, Undo2 } from '@tuturuuu/icons/lucide';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { toast } from '@tuturuuu/ui/sonner';
import { Textarea } from '@tuturuuu/ui/textarea';
import { useState } from 'react';
import type { ChatTurn } from '../../chat/types';
import type { ClarifyPayload, ConceptPayload, FactPayload, LinkPayload } from '../../learning/extract';
import type { Plan } from '../../plans/types';
import { api } from '../api';
import { useI18n } from '../i18n';
import {
  type LearningItem, learningApi, learningSettingsQuery, type TurnLearning, turnLearningQuery, useInvalidateLinks,
} from '../learning-api';
import { collectionsQuery, useInvalidate } from '../queries';
import type { LinkedRecord } from '../types';

/** Turns already scanned as fresh in this page, so a remount or refetch never applies twice. */
const scannedFresh = new Set<string>();

/**
 * What the user's own message offers to remember, as cards under a finished answer. A newly
 * committed turn (`fresh`) is read locally once, and in auto mode its clear matches applied;
 * any other turn only shows what it already proposed. A model is asked only from its button.
 */
type CardsProps = { turn: ChatTurn; threadId: string; onReply: (text: string) => void; fresh: boolean };

export function LearningCards(props: CardsProps) {
  const { t, language } = useI18n();
  const { turn, threadId } = props;
  const [expanded, setExpanded] = useState<string>();
  return (
    <>
      <TurnCards {...props} fresh={props.fresh && turn.learnOnSend === true} />
      {turn.priorReceipts?.map(({ id, createdAt }) => (
        <div key={id} className="mt-2 text-sm">
          <Button type="button" size="sm" variant="ghost" aria-expanded={expanded === id}
            onClick={() => setExpanded(expanded === id ? undefined : id)}>
            {t('history.title')} · <DateText value={createdAt} clock="minutes" />
          </Button>
          {expanded === id && <PriorReceipt threadId={threadId} turnId={id} />}
        </div>
      ))}
    </>
  );
}

function PriorReceipt({ threadId, turnId }: { threadId: string; turnId: string }) {
  const { t, errorMessage } = useI18n();
  const client = useQueryClient();
  const invalidate = useInvalidateLinks();
  const invalidateRecords = useInvalidate();
  const learning = useQuery({ ...turnLearningQuery(turnId), staleTime: 0 });
  const queryKey = ['plans', threadId];
  const plans = useQuery({
    queryKey, staleTime: 0,
    queryFn: ({ signal }) => api<Plan[]>(`/api/plans/${threadId}`, { signal }),
    select: (items) => items.find((item) => item.turnId === turnId),
  });
  const undo = useMutation({
    mutationFn: async (target: Plan | LearningItem) => {
      if ('revision' in target) {
        await api(`/api/plans/${threadId}/turns/${turnId}`, {
          method: 'POST', body: { action: 'undo', id: target.id, revision: target.revision },
        });
        await Promise.all([client.invalidateQueries({ queryKey }), invalidateRecords()]);
      } else {
        await learningApi.act(target.id, 'undo');
      }
      await invalidate();
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const plan = plans.data;
  const error = plans.error ?? learning.error;
  return (
    <div className="grid gap-2 py-2">
      {(learning.isPending || plans.isPending) && <Loading />}
      {error && <p role="alert">{errorMessage(error)}</p>}
      {plan?.status === 'applied' && plan.result && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {t('plan.applied', { records: plan.result.records.length, links: plan.result.links.length })}
          <Button type="button" size="sm" variant="ghost" disabled={undo.isPending} onClick={() => undo.mutate(plan)}>
            <Undo2 aria-hidden="true" />{t('plan.undo')}
          </Button>
        </div>
      )}
      {plan?.status === 'undone' && (
        <p>{t('plan.undone')} {plan.result?.keptRecords || plan.result?.keptLinks
          ? t('plan.kept', { records: plan.result?.keptRecords ?? 0, links: plan.result?.keptLinks ?? 0 }) : null}</p>
      )}
      {learning.data?.items.map((item) => (
        item.status === 'accepted' || item.status === 'auto' || item.status === 'undone'
          ? <DoneRow key={item.id} item={item} busy={undo.isPending} onAct={() => undo.mutate(item)}
              name={(id) => item.records[id]?.title || t('records.untitled')} archived />
          : null
      ))}
    </div>
  );
}

function TurnCards({ turn, threadId, onReply, fresh }: CardsProps) {
  const { t, errorMessage } = useI18n();
  const client = useQueryClient();
  const invalidate = useInvalidateLinks();
  const settings = useQuery(learningSettingsQuery);
  const mode = settings.data?.mode ?? 'off';
  const key = turnLearningQuery(turn.id).queryKey;
  const learning = useQuery({
    ...turnLearningQuery(turn.id),
    enabled: mode !== 'off' || turn.hasLearningReceipt === true,
    queryFn: () => {
      if (mode === 'off' || !fresh || scannedFresh.has(turn.id)) return api<TurnLearning>(`/api/learning/turns/${turn.id}`);
      scannedFresh.add(turn.id);
      return learningApi.scan(threadId, turn.id, true);
    },
  });
  const put = (next: TurnLearning) => client.setQueryData(key, next);
  const looking = useIsMutating({ mutationKey: lookKey(turn.id) }) > 0;
  const act = useMutation({
    mutationFn: ({ id, action, body }: { id: string; action: 'accept' | 'skip' | 'undo'; body?: Record<string, string> }) => learningApi.act(id, action, body),
    onSuccess: async (item) => {
      const current = client.getQueryData<TurnLearning>(key);
      if (current) put({ ...current, items: current.items.map((each) => (each.id === item.id ? item : each)) });
      if (item.status !== 'skipped') await invalidate();
      if (item.kind === 'clarify') void client.invalidateQueries({ queryKey: key });
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  if (!learning.data) return null;
  const items = mode === 'off'
    ? learning.data.items.filter((item) => item.status === 'accepted' || item.status === 'auto')
    : learning.data.items;
  if (mode === 'off' && !items.length) return null;
  if (!items.length && !looking) return null;

  return (
    <section aria-label={t('learning.cards')} className="mt-2 space-y-2" data-learning-cards="">
      {items.length > 0 && (
        <h4 className="flex items-center gap-1.5 font-medium text-muted-foreground text-xs">
          <Brain className="size-3.5" aria-hidden="true" />
          {t('learning.cards')}
        </h4>
      )}
      {items.length > 0 && <ul className="grid gap-2">
        {items.map((item) => (
          <li key={item.id}>
            <LearningCard
              item={item}
              busy={act.isPending && act.variables?.id === item.id}
              onAct={(action, body) => act.mutate({ id: item.id, action, body })}
              onReply={onReply}
            />
          </li>
        ))}
      </ul>}
      {looking && <p role="status" className="flex items-center gap-2 text-muted-foreground text-sm"><LoaderCircle className="size-4 motion-safe:animate-spin" aria-hidden="true" />{t('learning.looking')}</p>}
    </section>
  );
}

const lookKey = (turnId: string) => ['learning', 'look', turnId];

/** Looking for things to remember, from the menu under an answer. What is found becomes cards above the row. */
export function LearningItems({ turn, threadId, fresh }: { turn: ChatTurn; threadId: string; fresh: boolean }) {
  const { t, language, errorMessage } = useI18n();
  const client = useQueryClient();
  const mode = useQuery(learningSettingsQuery).data?.mode ?? 'off';
  const { queryKey } = turnLearningQuery(turn.id);
  const found = useQuery({ ...turnLearningQuery(turn.id), enabled: false }).data;
  const looking = useIsMutating({ mutationKey: lookKey(turn.id) }) > 0;
  // The menu is closed by the time an answer comes, so nothing here may depend on it being open.
  const look = useMutation({
    mutationKey: lookKey(turn.id),
    mutationFn: (model: boolean) => model
      ? learningApi.extract(threadId, turn.id, { provider: turn.provider, model: turn.model, locale: language })
      : learningApi.scan(threadId, turn.id, false),
    onSuccess: (next, model) => {
      const before = new Set(client.getQueryData<TurnLearning>(queryKey)?.items.map((item) => item.id));
      if (!next.items.some((item) => !before.has(item.id))) toast.info(t(model ? 'learning.extractNone' : 'learning.scanNone'));
      client.setQueryData(queryKey, next);
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  if (mode === 'off' || !found) return null;
  return (
    <>
      {!found.items.length && !(fresh && turn.learnOnSend === true) && (
        <DropdownMenuItem disabled={looking} onSelect={() => look.mutate(false)}><Brain aria-hidden="true" />{t('learning.scan')}</DropdownMenuItem>
      )}
      {found.model && !found.modelUsed && (
        <DropdownMenuItem disabled={looking} title={t('learning.extractHint', { model: turn.model })} onSelect={() => look.mutate(true)}><Sparkles aria-hidden="true" />{t('learning.extract')}</DropdownMenuItem>
      )}
    </>
  );
}

type Act = (action: 'accept' | 'skip' | 'undo', body?: Record<string, string>) => void;

function LearningCard({ item, busy, onAct, onReply }: { item: LearningItem; busy: boolean; onAct: Act; onReply: (text: string) => void }) {
  const { t } = useI18n();
  const name = (id: string) => item.records[id]?.title || t('records.untitled');
  if (item.status !== 'proposed') return <DoneRow item={item} busy={busy} onAct={onAct} name={name} />;
  return (
    <div className="space-y-2 rounded-lg border bg-card p-3 text-sm" data-kind={item.kind}>
      {item.origin === 'model' && <Badge variant="outline" className="text-xs">{t('learning.fromModel')}</Badge>}
      {item.stale ? (
        <p className="text-muted-foreground">{t('learning.stale')}</p>
      ) : item.kind === 'link' ? (
        <LinkCard payload={item.payload as LinkPayload} name={name} busy={busy} onAct={onAct} />
      ) : item.kind === 'fact' ? (
        <FactCard payload={item.payload as FactPayload} name={name} busy={busy} onAct={onAct} />
      ) : item.kind === 'concept' ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p>{t('learning.concept', { title: (item.payload as ConceptPayload).title })}</p>
          <Button type="button" size="sm" disabled={busy} onClick={() => onAct('accept')}>{t('learning.create')}</Button>
        </div>
      ) : (
        <ClarifyCard item={item} payload={item.payload as ClarifyPayload} busy={busy} onAct={onAct} onReply={onReply} />
      )}
      <div className="flex justify-end">
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => onAct('skip')}>{t('learning.skip')}</Button>
      </div>
    </div>
  );
}

function LinkCard({ payload, name, busy, onAct }: { payload: LinkPayload; name: (id: string) => string; busy: boolean; onAct: Act }) {
  const { t } = useI18n();
  const [label, setLabel] = useState(payload.label);
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        onAct('accept', { label: label.trim() });
      }}
    >
      <Link2 className="size-4 text-muted-foreground" aria-hidden="true" />
      <span className="min-w-0 flex-1">{t('learning.link', { a: name(payload.sourceId), b: name(payload.targetId) })}</span>
      <Input
        value={label}
        maxLength={60}
        onChange={(event) => setLabel(event.target.value)}
        placeholder={t('relationships.labelPlaceholder')}
        aria-label={t('relationships.label')}
        className="h-8 w-44"
      />
      <Button type="submit" size="sm" disabled={busy}>{t('learning.saveLink')}</Button>
    </form>
  );
}

function FactCard({ payload, name, busy, onAct }: { payload: FactPayload; name: (id: string) => string; busy: boolean; onAct: Act }) {
  const { t, collectionName } = useI18n();
  const settings = useQuery(learningSettingsQuery);
  const collections = useQuery(collectionsQuery);
  const target = collections.data?.find((item) => item.id === settings.data?.collectionId);
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(payload.text);
  return (
    <div className="space-y-2">
      <p className="font-medium">{t('learning.fact')}</p>
      {editing ? (
        <Textarea value={text} maxLength={1_000} onChange={(event) => setText(event.target.value)} aria-label={t('learning.factText')} placeholder={t('learning.factText')} />
      ) : (
        <blockquote className="border-l-2 pl-3 text-muted-foreground">{text}</blockquote>
      )}
      {payload.subjects.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {payload.subjects.map((id) => <Badge key={id} variant="secondary">{name(id)}</Badge>)}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {target && <span className="mr-auto text-muted-foreground text-xs">{t('learning.collection')}: {collectionName(target)}</span>}
        {!editing && <Button type="button" size="sm" variant="outline" onClick={() => setEditing(true)}>{t('learning.edit')}</Button>}
        <Button type="button" size="sm" disabled={busy || !text.trim()} onClick={() => onAct('accept', text.trim() === payload.text ? {} : { text: text.trim() })}>
          {t('learning.save')}
        </Button>
      </div>
    </div>
  );
}

function ClarifyCard({ item, payload, busy, onAct, onReply }: { item: LearningItem; payload: ClarifyPayload; busy: boolean; onAct: Act; onReply: (text: string) => void }) {
  const { t, collectionName } = useI18n();
  const collections = useQuery(collectionsQuery);
  const where = (record: LinkedRecord) => {
    const collection = collections.data?.find((each) => each.id === record.collectionId);
    return collection ? collectionName(collection) : '';
  };
  const options = payload.options.flatMap((id) => (item.records[id] ? [item.records[id] as LinkedRecord] : []));
  return (
    <div className="space-y-2">
      <p className="font-medium">{t('learning.clarify', { name: payload.mention })}</p>
      {payload.sentence && <blockquote className="border-l-2 pl-3 text-muted-foreground text-xs">{plainText(payload.sentence)}</blockquote>}
      <div className="flex flex-wrap gap-1.5">
        {options.map((record) => (
          <Button key={record.id} type="button" size="sm" variant="outline" disabled={busy} onClick={() => onAct('accept', { choice: record.id })}>
            {record.title || t('records.untitled')}
            {where(record) && <span className="text-muted-foreground text-xs">· {where(record)}</span>}
          </Button>
        ))}
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => onAct('skip')}>{t('learning.clarifyNone')}</Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => onReply(t('learning.clarifyReplyText', { name: payload.mention }))}>
          <MessageSquare aria-hidden="true" />
          {t('learning.clarifyReply')}
        </Button>
      </div>
    </div>
  );
}

function DoneRow({ item, busy, onAct, name, archived }: {
  item: LearningItem; busy: boolean; onAct: Act; name: (id: string) => string; archived?: boolean;
}) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const result = item.result ?? {};
  const done = item.status === 'accepted' || item.status === 'auto';
  const record = done ? (result.records ?? []).map((id) => item.records[id]).find(Boolean) : undefined;
  const kept = result.keptLinks?.length ? t('plan.kept', { records: result.kept?.length ?? 0, links: result.keptLinks.length })
    : result.kept?.length ? t('learning.kept', { n: result.kept.length }) : '';
  const text = item.status === 'skipped' ? t('learning.skipped')
    : item.status === 'undone' ? [t('learning.undone'), kept].filter(Boolean).join(' · ')
    : result.existing ? t('learning.done.existing')
    : item.kind === 'clarify' && result.choice ? t('learning.done.clarify', { name: name(result.choice) })
    : t(`learning.done.${item.kind}` as const);
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed px-3 py-1.5 text-muted-foreground text-xs" data-status={item.status}>
      {done && <Check className="size-3.5" aria-hidden="true" />}
      <span className="min-w-0 flex-1 truncate">
        {text}
        {item.status === 'auto' ? ` · ${t('learning.auto')}` : ''}
      </span>
      {record && (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-6"
          onClick={() => void navigate({ to: '/c/$collectionId', params: { collectionId: record.collectionId }, search: { record: record.id } })}
        >
          {t('learning.open')}
        </Button>
      )}
      {(done || !archived) && (
        <Button type="button" size="sm" variant="ghost" className="h-6" disabled={busy} onClick={() => onAct('undo')}>
          <Undo2 aria-hidden="true" />
          {done ? t('learning.undo') : t('learning.showAgain')}
        </Button>
      )}
    </div>
  );
}
