import { useQuery } from '@tanstack/react-query';
import { TriangleAlert } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { cn } from '@tuturuuu/utils/format';
import { useI18n } from '../i18n';
import { costStopped, nextLimit } from '../improve-api';
import { mindStatusQuery, useMindSettings } from '../mind-api';
import { dollars } from './budget-settings';

/** One line when the cost limit ended today's background work, and one click to go on. Nothing otherwise. */
export function CostStopped({ className }: { className?: string }) {
  const { t, language } = useI18n();
  const status = useQuery(mindStatusQuery).data;
  const save = useMindSettings();
  const limit = status?.settings.aiDailyUsd;
  if (!status || limit == null || !costStopped(status)) return null;
  const next = nextLimit(limit, status.ai.spent);
  return (
    <div role="status" className={cn('flex flex-wrap items-center gap-x-3 gap-y-2 text-sm', className)}>
      <p className="flex min-w-0 flex-1 basis-64 items-start gap-2"><TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
        {t('improve.stopped', { spent: dollars(status.ai.spent, language), limit: dollars(limit, language) })}</p>
      <Button size="sm" variant="outline" disabled={save.isPending} onClick={({ currentTarget }) => {
        // This line goes away with its button, so the keyboard goes on from what surrounds it.
        const around = currentTarget.closest<HTMLElement>('[tabindex="-1"]');
        void save.mutateAsync({ aiDailyUsd: next }).then(() => around?.focus(), () => { /* The mutation says what went wrong. */ });
      }}>
        {next === null ? t('improve.unlimit') : t('improve.raise', { limit: dollars(next, language) })}</Button>
    </div>
  );
}
