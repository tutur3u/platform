import React, { useState } from 'react';
import {
  type CategoryFilterTab,
  CategoryListScreen,
} from '../../features/finance/CategoryListScreen';
import { FinanceBudgetsScreen } from '../../features/finance/FinanceBudgetsScreen';
import { getMessages } from '../../l10n';
import { budgetItem, gateOf, nameOf } from './financeItems';
import { type PageProps, usePageReload, useStore } from './page';

export function CategoriesPage({ finance, locale, active, onBack }: PageProps) {
  const m = getMessages(locale);
  const [filter, setFilter] = useState<CategoryFilterTab>('all');
  const { categories } = finance;
  const state = useStore(categories);
  const refreshControl = usePageReload(categories.refresh, active);
  return (
    <CategoryListScreen
      {...gateOf(state, state.value !== undefined, locale)}
      locale={locale}
      categories={(state.value ?? []).map(({ id, name, isExpense }) => ({
        id,
        name: nameOf(name, m.financeCategory),
        isExpense,
      }))}
      workspaceCurrency=""
      filter={filter}
      onFilterChange={setFilter}
      canCreate={false}
      canEdit={false}
      canDelete={false}
      onBack={onBack}
      onRetry={() => void categories.refresh()}
      refreshControl={refreshControl}
    />
  );
}

export function BudgetsPage({
  finance,
  locale,
  active,
  showAmounts,
  toggleAmounts,
  onBack,
}: PageProps) {
  const { budgets } = finance;
  const state = useStore(budgets);
  const refreshControl = usePageReload(budgets.refresh, active);
  return (
    <FinanceBudgetsScreen
      {...gateOf(state, state.value !== undefined, locale)}
      locale={locale}
      currency=""
      budgets={(state.value ?? []).map((budget) => budgetItem(budget, locale))}
      showAmounts={showAmounts}
      onToggleAmounts={toggleAmounts}
      canManage={false}
      onBack={onBack}
      onRetry={() => void budgets.refresh()}
      refreshControl={refreshControl}
    />
  );
}
