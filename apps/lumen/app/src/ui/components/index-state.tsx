import { CircleAlert, CircleCheck, Clock, RefreshCw } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Progress } from '@tuturuuu/ui/progress';
import type { IndexStatus as Whole } from '../../embeddings/types';
import { ApiError } from '../api';
import { useI18n } from '../i18n';
import { useSettingsNavigation } from '../settings-navigation';
import { Fact } from './icon-fact';

type IndexStatus = Omit<Whole, 'next'>;

/** How many records can be found by meaning, and why the rest cannot yet. */
export function IndexState({ status }: { status: IndexStatus }) {
  const { t, language, errorMessage } = useI18n();
  const settings = useSettingsNavigation();
  const { state, ready, total, reason, retryAt } = status;
  const count = t('embeddings.count', { n: ready, total });
  // The tip is all a screen reader gets.
  const tip = (text: string) => `${count}. ${text}`;
  if (state === 'off') return null;
  if (state === 'ready') return <Fact icon={CircleCheck} tone="good" text={count} tip={tip(t('embeddings.ready'))} />;
  if (state === 'indexing') return <Fact icon={RefreshCw} text={count} tip={tip(t('embeddings.indexing'))} />;
  if (state === 'waiting') {
    return <Fact icon={Clock} text={count} tip={tip(reason === 'embeddings_waiting' ? t('embeddings.waiting') : reason ? errorMessage(new ApiError(reason)) : t('embeddings.start'))} />;
  }
  const later = retryAt && retryAt > Date.now()
    ? t('embeddings.retry', { time: new Intl.DateTimeFormat(language, { timeStyle: 'short' }).format(retryAt) }) : '';
  return (
    <>
      <span role="status" className="fact" data-tone="warning" title={later || undefined}>
        <CircleAlert aria-hidden="true" className="size-3.5 shrink-0" />
        <span className="min-w-0">{errorMessage(new ApiError(reason ?? 'embeddings_unavailable'))}{later && <span className="sr-only"> {later}</span>}</span>
      </span>
      {reason?.startsWith('embeddings_budget') && <Button type="button" size="sm" variant="outline" className="h-7" onClick={() => settings.open('insights', 'budget')}>{t('insights.budget')}</Button>}
    </>
  );
}

/** A thin line until every record is ready. */
export function IndexLine({ status, name }: { status: IndexStatus; name: string }) {
  const { t } = useI18n();
  const { state, ready, total } = status;
  if (state === 'off' || ready >= total) return null;
  return (
    <div className="px-4 pb-2">
      <Progress value={(100 * ready) / total} aria-label={name} aria-valuetext={t('embeddings.count', { n: ready, total })} className="h-1" />
    </div>
  );
}
