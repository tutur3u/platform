'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PiggyBank, Plus } from '@tuturuuu/icons';
import { deleteBudget, listBudgets } from '@tuturuuu/internal-api';
import type { FinanceBudget } from '@tuturuuu/types';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { Card } from '@tuturuuu/ui/card';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@tuturuuu/ui/dialog';
import { Empty } from '@tuturuuu/ui/empty';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import { toast } from '@tuturuuu/ui/sonner';
import { getCurrencyLocale } from '@tuturuuu/utils/currencies';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { FinancePageHeader } from '../shared/finance-page';
import { BudgetCard } from './budget-card';
import { BudgetsSummary } from './budgets-summary';
import { BudgetForm } from './form';

interface BudgetsPageProps {
  wsId: string;
  currency?: string;
  searchParams: {
    create?: string;
    q?: string;
    page?: string;
    pageSize?: string;
  };
}

export default function BudgetsPage({
  wsId,
  currency: defaultCurrency = 'USD',
  searchParams,
}: BudgetsPageProps) {
  const t = useTranslations('finance-budgets');
  const [isCreateDialogOpen, setIsCreateDialogOpen] = useState(
    searchParams.create === 'budget'
  );
  const [editingBudget, setEditingBudget] = useState<FinanceBudget | null>(
    null
  );
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const queryClient = useQueryClient();

  useEffect(() => {
    if (searchParams.create === 'budget') setIsCreateDialogOpen(true);
  }, [searchParams.create]);

  const { data: budgets, isLoading } = useQuery({
    queryKey: ['budgets', wsId],
    queryFn: () => listBudgets(wsId),
  });
  // A budget keeps its own currency, and a new one starts in the report currency.
  const currencyOf = (budget: FinanceBudget) =>
    budget.currency ?? defaultCurrency;
  const currencies = budgets?.length
    ? [...new Set(budgets.map(currencyOf))]
    : [defaultCurrency];

  const deleteBudgetMutation = useMutation({
    mutationFn: async (id: string) => {
      setDeletingId(id);
      await deleteBudget(wsId, id);
    },
    onSuccess: () => {
      toast.success(t('deleted_successfully'));
      void queryClient.invalidateQueries({ queryKey: ['budgets', wsId] });
      void queryClient.invalidateQueries({ queryKey: ['budget_status', wsId] });
    },
    onError: () => {
      toast.error(t('failed_to_delete'));
    },
    onSettled: () => {
      setDeletingId(null);
    },
  });

  return (
    <div className="space-y-6">
      <FinancePageHeader
        title={t('plural')}
        description={
          <span className="inline-flex flex-wrap items-center gap-2">
            <span>{t('title_description')}</span>
            {currencies.map((currency) => (
              <Badge key={currency} variant="secondary">
                {currency}
              </Badge>
            ))}
          </span>
        }
        actions={
          <Dialog
            open={isCreateDialogOpen}
            onOpenChange={setIsCreateDialogOpen}
          >
            <DialogTrigger asChild>
              <Button>
                <Plus className="size-4" />
                {t('create')}
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-2xl">
              <DialogHeader>
                <DialogTitle>{t('create_new')}</DialogTitle>
              </DialogHeader>
              <BudgetForm
                wsId={wsId}
                currency={defaultCurrency}
                onSuccess={() => setIsCreateDialogOpen(false)}
              />
            </DialogContent>
          </Dialog>
        }
      />

      {isLoading ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[1, 2, 3, 4].map((i) => (
              <Skeleton key={i} className="h-21" />
            ))}
          </div>
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-56" />
            ))}
          </div>
        </div>
      ) : budgets && budgets.length > 0 ? (
        <div className="space-y-4">
          <BudgetsSummary budgets={budgets} currency={defaultCurrency} />
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {budgets.map((budget) => (
              <BudgetCard
                key={budget.id}
                budget={budget}
                currency={currencyOf(budget)}
                deletingId={deletingId}
                locale={getCurrencyLocale(currencyOf(budget))}
                onDelete={(id) => deleteBudgetMutation.mutate(id)}
                onEdit={setEditingBudget}
              />
            ))}
          </div>
        </div>
      ) : (
        <Card>
          <Empty announce icon={PiggyBank} title={t('empty_description')} />
        </Card>
      )}

      {/* Edit Dialog */}
      <Dialog
        open={!!editingBudget}
        onOpenChange={(open) => !open && setEditingBudget(null)}
      >
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t('edit_budget')}</DialogTitle>
          </DialogHeader>
          {editingBudget && (
            <BudgetForm
              wsId={wsId}
              currency={currencyOf(editingBudget)}
              budgetId={editingBudget.id}
              initialData={{
                name: editingBudget.name,
                description: editingBudget.description || '',
                amount: String(editingBudget.amount),
                period: editingBudget.period as 'monthly' | 'yearly' | 'custom',
                start_date: editingBudget.start_date,
                end_date: editingBudget.end_date || '',
                alert_threshold: String(editingBudget.alert_threshold),
                category_id: editingBudget.category_id || '',
                wallet_id: editingBudget.wallet_id || '',
              }}
              onSuccess={() => setEditingBudget(null)}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
