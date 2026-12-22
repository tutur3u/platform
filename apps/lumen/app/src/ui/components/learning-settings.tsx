import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { Button } from '@tuturuuu/ui/button';
import { toast } from '@tuturuuu/ui/sonner';
import { Switch } from '@tuturuuu/ui/switch';
import { useId } from 'react';
import { useI18n } from '../i18n';
import { learningApi, learningReviewQuery, type LearningMode, type LearningSettings as Settings, learningSettingsQuery, useInvalidateLinks } from '../learning-api';
import { collectionsQuery } from '../queries';
import { SettingsRow, SettingsSection } from './settings-section';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';

const MODES: LearningMode[] = ['off', 'review', 'auto'];

/** Whether and how chat teaches Lumen, and the proposals waiting for review. */
export function LearningSettings() {
  const { t, collectionName, errorMessage } = useI18n();
  const ids = useId();
  const client = useQueryClient();
  const navigate = useNavigate();
  const invalidate = useInvalidateLinks();
  const settings = useQuery(learningSettingsQuery);
  const collections = useQuery(collectionsQuery);
  const review = useQuery({ ...learningReviewQuery, enabled: (settings.data?.mode ?? 'off') !== 'off' });
  const save = useMutation({
    mutationFn: (next: Partial<Settings>) => learningApi.saveSettings(next),
    onSuccess: (next) => {
      client.setQueryData(learningSettingsQuery.queryKey, next);
      void client.invalidateQueries({ queryKey: ['learning'] });
      toast.success(t('settings.saved'));
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  const act = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'accept' | 'skip' }) => learningApi.act(id, action),
    onSuccess: () => invalidate(),
    onError: (error) => toast.error(errorMessage(error)),
  });
  const value = settings.data;
  const waiting = review.data?.items ?? [];
  const textCollections = (collections.data ?? []).filter((item) => item.fields[0]?.type === 'text' || item.fields[0]?.type === 'longtext');

  return (
    <SettingsSection id="learning" title={t('learning.settings.title')} description={t('learning.settings.description')}>
      <SettingsRow label={<label htmlFor={`${ids}-mode`}>{t('learning.settings.mode')}</label>} hint={t('learning.settings.modeHint')}>
        <Select value={value?.mode ?? 'off'} disabled={!value || save.isPending} onValueChange={(mode) => save.mutate({ mode: mode as LearningMode })}>
          <SelectTrigger id={`${ids}-mode`} className="w-52">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {MODES.map((mode) => <SelectItem key={mode} value={mode}>{t(`learning.settings.mode.${mode}` as const)}</SelectItem>)}
          </SelectContent>
        </Select>
      </SettingsRow>
      {value && value.mode !== 'off' && (
        <>
          <SettingsRow label={<label htmlFor={`${ids}-model`}>{t('learning.settings.model')}</label>} hint={t('learning.settings.modelHint')}>
            <Switch id={`${ids}-model`} checked={value.model} disabled={save.isPending} onCheckedChange={(model) => save.mutate({ model })} />
          </SettingsRow>
          <SettingsRow label={<label htmlFor={`${ids}-collection`}>{t('learning.settings.collection')}</label>}>
            <Select value={value.collectionId} disabled={save.isPending} onValueChange={(collectionId) => save.mutate({ collectionId })}>
              <SelectTrigger id={`${ids}-collection`} className="w-52">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {textCollections.map((item) => <SelectItem key={item.id} value={item.id}>{collectionName(item)}</SelectItem>)}
              </SelectContent>
            </Select>
          </SettingsRow>
          <div className="space-y-2 p-4">
            <h4 className="font-medium text-sm">{t('learning.settings.review', { n: waiting.length })}</h4>
            {!waiting.length ? (
              <p className="text-muted-foreground text-sm">{t('learning.settings.reviewEmpty')}</p>
            ) : (
              <ul className="divide-y rounded-md border">
                {waiting.map((item) => (
                  <li key={item.id} className="flex flex-wrap items-center gap-2 p-2 text-sm">
                    <div className="min-w-0 flex-1">
                      <div className="truncate">{describe(item, t)}</div>
                      <div className="truncate text-muted-foreground text-xs">{item.threadTitle || item.question}</div>
                    </div>
                    {item.kind !== 'clarify' && !item.stale && (
                      <Button type="button" size="sm" variant="outline" disabled={act.isPending} onClick={() => act.mutate({ id: item.id, action: 'accept' })}>
                        {item.kind === 'link' ? t('learning.saveLink') : item.kind === 'concept' ? t('learning.create') : t('learning.save')}
                      </Button>
                    )}
                    <Button type="button" size="sm" variant="ghost" disabled={act.isPending} onClick={() => act.mutate({ id: item.id, action: 'skip' })}>
                      {t('learning.skip')}
                    </Button>
                    <Button type="button" size="sm" variant="ghost" onClick={() => void navigate({ to: '/chat', search: { thread: item.threadId } })}>
                      {t('learning.settings.openChat')}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
    </SettingsSection>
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
