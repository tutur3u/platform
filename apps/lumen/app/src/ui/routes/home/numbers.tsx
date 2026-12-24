import { Link } from '@tanstack/react-router';
import { cn } from '@tuturuuu/utils/format';
import type { HomeNumbers } from '../../../mind/types';
import { useI18n } from '../../i18n';
import { softens } from '../../lib/list-motion';
import { CHANGED, DUE, type Filters, LINKED } from '../../lib/explorer-query';

/** The list of everything that is late, the earliest first. */
export const overdueList = (numbers: HomeNumbers): { search: { f: Filters; sort: string } } => ({ search: { f: { [DUE]: { to: numbers.yesterday } }, sort: DUE } });

/** What there is and what waits. Each number opens the list of exactly the records it counts. */
export function Numbers({ numbers }: { numbers: HomeNumbers }) {
  const { t, language } = useI18n();
  const items: { key: 'overdue' | 'soon' | 'changed' | 'alone' | 'records'; n: number; f?: Filters; sort?: string }[] = [
    { key: 'overdue', n: numbers.overdue, ...overdueList(numbers).search },
    { key: 'soon', n: numbers.soon, f: { [DUE]: { from: numbers.today, to: numbers.until } }, sort: DUE },
    // In a young workspace everything is new, so this would only repeat the total.
    ...(numbers.changed === numbers.records ? [] : [{ key: 'changed' as const, n: numbers.changed, f: { [CHANGED]: { from: numbers.since } } }]),
    { key: 'alone', n: numbers.alone, f: { [LINKED]: { in: ['false'] } } },
    { key: 'records', n: numbers.records },
  ];
  return (
    <ul aria-label={t('home.numbers')} className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-border sm:grid-flow-col sm:grid-cols-none sm:auto-cols-fr">
      {items.map(({ key, n, f, sort }) => (
        <li key={key} className="bg-card last:odd:max-sm:col-span-2">
          <Link to="/explorer" search={{ f, sort }}
            className="group flex h-full flex-col-reverse justify-end gap-0.5 px-4 py-3 outline-none transition-colors hover:bg-accent">
            <span className="text-muted-foreground text-sm group-hover:underline">{t(key === 'records' && n === 1 ? 'home.number.recordsOne' : `home.number.${key}`)}</span>
            <span ref={softens} className={cn('font-semibold text-2xl tabular-nums', key === 'overdue' && n > 0 && 'text-destructive')}>{n.toLocaleString(language)}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
