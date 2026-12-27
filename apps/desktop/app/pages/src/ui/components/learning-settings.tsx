import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Boxes, Brain, CircleHelp, CircleOff, GraduationCap, Lightbulb, Link2, ListChecks, MessageCircleQuestion, MessageSquare, ScanSearch, UserRound, X } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { Switch } from '@tuturuuu/ui/switch';
import { useId } from 'react';
import { useI18n } from '../i18n';
import { learningApi, learningReviewQuery, type LearningMode, type LearningSettings as Settings, learningSettingsQuery, useInvalidateLinks } from '../learning-api';
import { mindStatusQuery, useMindSettings } from '../mind-api';
import { collectionsQuery } from '../queries';
import { useSettingsNavigation } from '../settings-navigation';
import { Fact, IconButton } from './icon-fact';
import { Loading } from './loading';
import { IconChoices, More, Setting } from './setting-parts';
import { SettingsSection } from './settings-section';
import './studio/entries.css';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';
import { settles } from '../lib/list-motion';

const MODES: LearningMode[] = ['off', 'review', 'auto'];
const MODE_ICONS = { off: CircleOff, review: MessageCircleQuestion, auto: ListChecks };
const KINDS = { link: Link2, concept: Lightbulb, clarify: CircleHelp, fact: UserRound };

/** Whether chats use what Lumen remembers, and how they teach it. */
export function MemoryInChats() {
  const { t, collectionName, errorMessage } = useI18n();
  const ids = useId();
  const client = useQueryClient();
  const recall = useQuery(mindStatusQuery).data?.settings.recall;
  const saveRecall = useMindSettings();
  const settings = useQuery(learningSettingsQuery);
  const collections = useQuery(collectionsQuery);
  const save = useMutation({
    mutationFn: (next: Partial<Settings>) => learningApi.saveSettings(next),
    onSuccess: (next) => {
      client.setQueryData(learningSettingsQuery.queryKey, next);
      void client.invalidateQueries({ queryKey: ['learning'] });
      toast.success(t('settings.saved'));
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const value = settings.data;
  const textCollections = (collections.data ?? []).filter((item) => item.fields[0]?.type === 'text' || item.fields[0]?.type === 'longtext');
  return (
    <SettingsSection id="memory-chats" title={t('memory.chats')} description={t('learning.settings.description')}>
      <Setting icon={Brain} label={<label htmlFor={`${ids}-use`}>{t('memory.use')}</label>} hint={t('memory.useHint')}>
        <Switch id={`${ids}-use`} checked={recall ?? false} disabled={recall === undefined || saveRecall.isPending}
          onCheckedChange={(next) => saveRecall.mutate({ recall: next })} />
      </Setting>
      <Setting icon={GraduationCap} label={t('learning.settings.mode')} hint={t('learning.settings.modeHint')}>
        <IconChoices label={t('learning.settings.mode')} value={value?.mode ?? 'off'} disabled={!value || save.isPending} onChange={(mode) => save.mutate({ mode })}
          choices={MODES.map((mode) => ({ value: mode, label: t(`learning.settings.mode.${mode}`), icon: MODE_ICONS[mode] }))} />
      </Setting>
      {value && value.mode !== 'off' && (
        <More>
          <Setting icon={ScanSearch} label={<label htmlFor={`${ids}-model`}>{t('learning.settings.model')}</label>} hint={t('learning.settings.modelHint')}>
            <Switch id={`${ids}-model`} checked={value.model} disabled={save.isPending} onCheckedChange={(model) => save.mutate({ model })} />
          </Setting>
          <Setting icon={Boxes} label={<label htmlFor={`${ids}-collection`}>{t('learning.settings.collection')}</label>}>
            <Select value={value.collectionId} disabled={save.isPending} onValueChange={(collectionId) => save.mutate({ collectionId })}>
              <SelectTrigger id={`${ids}-collection`} className="w-56">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {textCollections.map((item) => <SelectItem key={item.id} value={item.id}>{collectionName(item)}</SelectItem>)}
              </SelectContent>
            </Select>
          </Setting>
        </More>
      )}
    </SettingsSection>
  );
}

/** What chats offered to remember and nobody has answered yet. */
export function LearningReview() {
  const { t, errorMessage } = useI18n();
  const navigate = useNavigate();
  const invalidate = useInvalidateLinks();
  const on = (useQuery(learningSettingsQuery).data?.mode ?? 'off') !== 'off';
  const review = useQuery({ ...learningReviewQuery, enabled: on });
  const act = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'accept' | 'skip' }) => learningApi.act(id, action),
    onSuccess: () => invalidate(),
    onError: (error) => toast.error(errorMessage(error)),
  });
  if (!on) return null;
  const waiting = review.data?.items ?? [];
  return (
    <SettingsSection id="memory-waiting" title={review.data ? t('learning.settings.review', { n: waiting.length }) : t('memory.waiting')} description={t('memory.waitingHint')}>
      {review.isError ? <div role="alert" className="flex flex-wrap items-center gap-2 p-4 text-sm md:px-5">
        {errorMessage(review.error)}
        <Button type="button" size="sm" variant="outline" onClick={() => void review.refetch()}>{t('app.retry')}</Button>
      </div> : review.isPending ? <Loading className="p-4 md:px-5" /> : !waiting.length ? <p className="p-4 text-muted-foreground text-sm md:px-5">{t('learning.settings.reviewEmpty')}</p> : <ul ref={settles} className="model-rows">
        {waiting.map((item) => (
          <li key={item.id} className="model-row review-row">
            <div className="flex min-w-0 items-start gap-2 text-sm">
              <Fact icon={KINDS[item.kind]} tip={t(`memory.kind.${item.kind}`)} />
              <div className="min-w-0 wrap-anywhere">
                <p>{describe(item, t)}</p>
                <p className="line-clamp-1 text-muted-foreground text-xs">{item.threadTitle || item.question}</p>
              </div>
            </div>
            <div className="model-row-actions">
              {item.kind !== 'clarify' && !item.stale && (
                <Button type="button" size="sm" variant="outline" disabled={act.isPending} onClick={() => act.mutate({ id: item.id, action: 'accept' })}>
                  {item.kind === 'link' ? t('learning.saveLink') : item.kind === 'concept' ? t('learning.create') : t('learning.save')}
                </Button>
              )}
              <IconButton label={t('learning.settings.openChat')} icon={MessageSquare} onClick={() => void navigate({ to: '/chat', search: { thread: item.threadId } })} />
              <IconButton label={t('learning.skip')} icon={X} disabled={act.isPending} onClick={() => act.mutate({ id: item.id, action: 'skip' })} />
            </div>
          </li>
        ))}
      </ul>}
    </SettingsSection>
  );
}

/** Where people may look for the switch that lives in Memory. */
export function MemoryLink() {
  const { t } = useI18n();
  const settings = useSettingsNavigation();
  return (
    <Setting icon={Brain} label={t('memory.chats')}>
      <Button size="sm" variant="outline" onClick={() => settings.open('memory', 'chats')}>{t('memory.open')}</Button>
    </Setting>
  );
}

type T = ReturnType<typeof useI18n>['t'];

function describe(item: { kind: string; payload: unknown; records: Record<string, { title: string } | null>; stale: boolean }, t: T) {
  if (item.stale) return t('learning.stale');
  const payload = item.payload as Record<string, unknown>;
  const name = (id: unknown) => (typeof id === 'string' && item.records[id]?.title) || t('records.untitled');
  if (item.kind === 'link') return t('learning.link', { a: name(payload.sourceId), b: name(payload.targetId) });
  if (item.kind === 'concept') return t('learning.concept', { title: String(payload.title ?? '') });
  if (item.kind === 'clarify') return t('learning.clarify', { name: String(payload.mention ?? '') });
  return `${t('learning.fact')} ${String(payload.text ?? '')}`;
}
