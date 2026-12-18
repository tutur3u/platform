'use client';

import { FileQuestion, Plus } from '@tuturuuu/icons';
import type { DebtLoanWithBalance } from '@tuturuuu/types/primitives/DebtLoan';
import { useTranslations } from 'next-intl';
import { Button } from '../../button';
import { Card } from '../../card';
import { Empty } from '../../empty';
import { DebtLoanCard } from './debt-loan-card';

interface Props {
  debtLoans: DebtLoanWithBalance[];
  wsId: string;
  currency?: string;
  onCreateNew?: () => void;
  emptyMessage?: string;
}

export function DebtLoanList({
  debtLoans,
  wsId,
  currency,
  onCreateNew,
  emptyMessage,
}: Props) {
  const t = useTranslations('ws-debt-loan');

  if (debtLoans.length === 0) {
    return (
      <Card>
        <Empty
          announce
          headingLevel={3}
          icon={FileQuestion}
          title={emptyMessage || t('no_entries')}
          description={t('no_entries_description')}
          action={
            onCreateNew ? (
              <Button onClick={onCreateNew}>
                <Plus className="size-4" />
                {t('create_first')}
              </Button>
            ) : undefined
          }
        />
      </Card>
    );
  }

  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {debtLoans.map((debtLoan) => (
        <DebtLoanCard
          key={debtLoan.id}
          debtLoan={debtLoan}
          wsId={wsId}
          currency={currency}
        />
      ))}
    </div>
  );
}
