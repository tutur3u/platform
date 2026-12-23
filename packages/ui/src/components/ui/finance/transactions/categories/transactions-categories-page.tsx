import { createAdminClient } from '@tuturuuu/supabase/next/server';
import FeatureSummary from '@tuturuuu/ui/custom/feature-summary';
import { CategoryBreakdownChart } from '@tuturuuu/ui/finance/shared/charts/category-breakdown-chart';
import { AmountFilterWrapper } from '@tuturuuu/ui/finance/transactions/categories/amount-filter-wrapper';
import { CategoriesDataTable } from '@tuturuuu/ui/finance/transactions/categories/categories-data-table';
import { TransactionCategoryForm } from '@tuturuuu/ui/finance/transactions/categories/form';
import { TypeFilterWrapper } from '@tuturuuu/ui/finance/transactions/categories/type-filter-wrapper';
import { Separator } from '@tuturuuu/ui/separator';
import { getWorkspace } from '@tuturuuu/utils/workspace-helper';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';

interface Props {
  wsId: string;
  currency?: string;
  workspace?: {
    id: string;
  } | null;
}

export default async function TransactionsCategoriesPage({
  wsId: id,
  currency = 'USD',
  workspace,
}: Props) {
  const resolvedWorkspace = workspace ?? (await getWorkspace(id));
  if (!resolvedWorkspace) notFound();
  const wsId = resolvedWorkspace.id;

  const t = await getTranslations();
  const defaultChartType = (await hasOnlyIncomeCategories(wsId))
    ? 'income'
    : 'expense';

  return (
    <>
      <FeatureSummary
        pluralTitle={t('ws-transaction-categories.plural')}
        singularTitle={t('ws-transaction-categories.singular')}
        description={t('ws-transaction-categories.description')}
        createTitle={t('ws-transaction-categories.create')}
        createDescription={t('ws-transaction-categories.create_description')}
        form={<TransactionCategoryForm wsId={wsId} />}
      />
      <Separator className="my-4" />
      <CategoryBreakdownChart
        wsId={wsId}
        currency={currency}
        defaultTransactionType={defaultChartType}
      />
      <Separator className="my-4" />
      <CategoriesDataTable
        wsId={wsId}
        currency={currency}
        filters={[
          <TypeFilterWrapper key="type-filter" />,
          <AmountFilterWrapper key="amount-filter" />,
        ]}
      />
    </>
  );
}

/**
 * Reads category types only. The table loads totals through the API, which
 * limits them to the transactions the signed-in member may see.
 */
async function hasOnlyIncomeCategories(wsId: string) {
  const supabase = await createAdminClient({ noCookie: true });

  const { data: categories, error } = await supabase
    .from('transaction_categories')
    .select('is_expense')
    .eq('ws_id', wsId);

  if (error) throw error;

  return (
    categories.length > 0 &&
    categories.every((category) => category.is_expense === false)
  );
}
