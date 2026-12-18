'use client';

import { Calendar, RefreshCw } from '@tuturuuu/icons';
import type {
  RecurringTransactionRecord,
  UpcomingRecurringTransactionRecord,
} from '@tuturuuu/internal-api/finance';
import { Empty } from '@tuturuuu/ui/empty';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import type { useTranslations } from 'next-intl';
import { FinancePanel } from '../shared/finance-page';
import { RecurringTransactionCard } from './recurring-transaction-card';
import { UpcomingTransactionCard } from './upcoming-transaction-card';

interface ActiveRecurringSectionProps {
  currency: string;
  deletingId: string | null;
  isLoading: boolean;
  locale: string;
  onDelete: (id: string) => void;
  onEdit: (transaction: RecurringTransactionRecord) => void;
  t: ReturnType<typeof useTranslations>;
  transactions: RecurringTransactionRecord[];
}

export function ActiveRecurringSection({
  currency,
  deletingId,
  isLoading,
  locale,
  onDelete,
  onEdit,
  t,
  transactions,
}: ActiveRecurringSectionProps) {
  return (
    <FinancePanel
      icon={<RefreshCw />}
      title={t('active_title')}
      count={isLoading ? undefined : transactions.length}
    >
      {isLoading ? (
        <RecurringRowsSkeleton />
      ) : transactions.length > 0 ? (
        <ul className="divide-y divide-border/70">
          {transactions.map((transaction) => (
            <RecurringTransactionCard
              key={transaction.id}
              currency={currency}
              deletingId={deletingId}
              locale={locale}
              onDelete={onDelete}
              onEdit={onEdit}
              t={t}
              transaction={transaction}
            />
          ))}
        </ul>
      ) : (
        <Empty compact icon={RefreshCw} title={t('no_active_transactions')} />
      )}
    </FinancePanel>
  );
}

interface UpcomingRecurringSectionProps {
  currency: string;
  locale: string;
  t: ReturnType<typeof useTranslations>;
  transactions: UpcomingRecurringTransactionRecord[];
}

export function UpcomingRecurringSection({
  currency,
  locale,
  t,
  transactions,
}: UpcomingRecurringSectionProps) {
  return (
    <FinancePanel
      icon={<Calendar />}
      title={t('upcoming_title')}
      count={transactions.length}
    >
      {transactions.length > 0 ? (
        <ul className="divide-y divide-border/70">
          {transactions.map((transaction, index) => (
            <UpcomingTransactionCard
              key={`${transaction.id}-${index}`}
              currency={currency}
              index={index}
              locale={locale}
              t={t}
              transaction={transaction}
            />
          ))}
        </ul>
      ) : (
        <Empty compact icon={Calendar} title={t('no_upcoming_transactions')} />
      )}
    </FinancePanel>
  );
}

function RecurringRowsSkeleton() {
  return (
    <div className="space-y-3 py-1">
      {[1, 2, 3].map((item) => (
        <div key={item} className="flex items-center justify-between gap-3">
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-2/5" />
            <Skeleton className="h-3 w-1/4" />
          </div>
          <Skeleton className="h-4 w-20" />
        </div>
      ))}
    </div>
  );
}
