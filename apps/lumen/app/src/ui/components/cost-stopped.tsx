import { useQuery } from '@tanstack/react-query';
import { TriangleAlert } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { cn } from '@tuturuuu/utils/format';
import type { MindStatus } from '../../mind/types';
import { useI18n } from '../i18n';
import { costStopped, DAILY_REQUESTS, nextLimit, stoppedBy } from '../improve-api';
import { mindStatusQuery, useMindSettings } from '../mind-api';
import { useSettingsNavigation } from '../settings-navigation';
import { dollars } from './budget-settings';

/** One line when a cost limit ended today's background work, and one click to go on. Nothing otherwise. `beside`: the limits are on the same page. */
export function CostStopped(line: { className?: string; beside?: boolean }) {
  const status = useQuery(mindStatusQuery).data;
  return status && costStopped(status) ? <Stopped {...line} status={status} /> : null;
}

function Stopped({ className, beside, status }: { className?: string; beside?: boolean; status: MindStatus }) {
  const { t, language } = useI18n();
  const save = useMindSettings();
  const settings = useSettingsNavigation();
  const { key, limit, spent, needs } = stoppedBy(status);
  if (limit === null) return null;
  const byNumber = key === 'everywhereUnpriced';
  const next = byNumber ? DAILY_REQUESTS.find((n) => n > spent) ?? null : nextLimit(limit, spent + needs);
  const all = key !== 'aiDailyUsd';
  const amount = (value: number) => byNumber ? t('auto.set.passes', { n: value }) : dollars(value, language);
  return (
    <div role="status" className={cn('flex flex-wrap items-center gap-x-3 gap-y-2 text-sm', className)}>
      <p className="flex min-w-0 flex-1 basis-64 items-start gap-2"><TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
        {t(!all ? 'improve.stopped' : byNumber ? 'improve.stoppedNumber' : spent < limit ? 'improve.stoppedSoon' : 'improve.stoppedAll', { spent: byNumber ? spent : amount(spent), limit: amount(limit), needs: amount(needs) })}</p>
      {all && !beside && <Button size="sm" variant="ghost" onClick={() => settings.open('autopilot', 'limits')}>{t('improve.openLimit')}</Button>}
      {!(byNumber && next === null) && <Button size="sm" variant="outline" disabled={save.isPending} onClick={({ currentTarget }) => {
        // This line goes away with its button, so the keyboard goes on from what surrounds it.
        const around = currentTarget.closest<HTMLElement>('[tabindex="-1"]');
        void save.mutateAsync({ [key]: next }).then(() => around?.focus(), () => { /* The mutation says what went wrong. */ });
      }}>
        {next === null ? t('improve.unlimit') : t('improve.raise', { limit: amount(next) })}</Button>}
    </div>
  );
}
