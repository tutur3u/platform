'use client';

import { Plus, Receipt, Tags } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import ModifiableDialogTrigger from '@tuturuuu/ui/custom/modifiable-dialog-trigger';
import { FinancePageHeader } from '@tuturuuu/ui/finance/shared/finance-page';
import { CategoryBreakdownChart } from '@tuturuuu/ui/finance/shared/charts/category-breakdown-chart';
import { FinanceSegmentedTabs } from '@tuturuuu/ui/finance/shared/segmented-tabs';
import { TagManager } from '@tuturuuu/ui/finance/tags/tag-manager';
import { AmountFilterWrapper } from '@tuturuuu/ui/finance/transactions/categories/amount-filter-wrapper';
import { CategoriesDataTable } from '@tuturuuu/ui/finance/transactions/categories/categories-data-table';
import { TransactionCategoryForm } from '@tuturuuu/ui/finance/transactions/categories/form';
import { TypeFilterWrapper } from '@tuturuuu/ui/finance/transactions/categories/type-filter-wrapper';
import { useTranslations } from 'next-intl';
import { parseAsString, useQueryState } from 'nuqs';
import { useEffect } from 'react';

type CategoriesTagsTab = 'categories' | 'tags';

interface Props {
  currency: string;
  defaultTab?: CategoriesTagsTab;
  wsId: string;
}

export default function CategoriesTagsTabs({
  currency,
  defaultTab = 'categories',
  wsId,
}: Props) {
  const t = useTranslations();
  const [tab, setTab] = useQueryState(
    'tab',
    parseAsString.withDefault(defaultTab).withOptions({
      shallow: true,
    })
  );
  const [create, setCreate] = useQueryState(
    'create',
    parseAsString.withDefault('').withOptions({
      shallow: true,
    })
  );

  const activeTab: CategoriesTagsTab = tab === 'tags' ? 'tags' : 'categories';
  const categoryCreateOpen = create === 'category';
  const tagCreateOpen = create === 'tag';

  useEffect(() => {
    if (tagCreateOpen && activeTab !== 'tags') {
      setTab('tags');
    }
  }, [activeTab, setTab, tagCreateOpen]);

  const viewSwitch = (
    <FinanceSegmentedTabs<CategoriesTagsTab>
      label={`${t('ws-transaction-categories.plural')} / ${t('ws-transaction-tags.plural')}`}
      value={activeTab}
      onValueChange={(nextTab) =>
        setTab(nextTab === defaultTab ? null : nextTab)
      }
      options={[
        {
          value: 'categories',
          label: (
            <>
              <Receipt className="size-4" />
              {t('ws-transaction-categories.plural')}
            </>
          ),
        },
        {
          value: 'tags',
          label: (
            <>
              <Tags className="size-4" />
              {t('ws-transaction-tags.plural')}
            </>
          ),
        },
      ]}
    />
  );

  if (activeTab === 'tags') {
    return (
      <TagManager
        wsId={wsId}
        currency={currency}
        toolbar={viewSwitch}
        openCreateDialog={tagCreateOpen}
        onOpenCreateDialogChange={(open) => setCreate(open ? 'tag' : null)}
      />
    );
  }

  return (
    <div className="space-y-6">
      <FinancePageHeader
        title={t('ws-transaction-categories.plural')}
        description={t('ws-transaction-categories.description')}
        toolbar={viewSwitch}
        actions={
          <ModifiableDialogTrigger
            trigger={
              <Button>
                <Plus className="size-4" />
                {t('ws-transaction-categories.create')}
              </Button>
            }
            form={<TransactionCategoryForm wsId={wsId} />}
            open={categoryCreateOpen}
            setOpen={(open) => setCreate(open ? 'category' : null)}
            title={t('ws-transaction-categories.singular')}
            createDescription={t(
              'ws-transaction-categories.create_description'
            )}
          />
        }
      />
      <CategoryBreakdownChart wsId={wsId} currency={currency} />
      <CategoriesDataTable
        wsId={wsId}
        currency={currency}
        filters={[
          <TypeFilterWrapper key="type-filter" />,
          <AmountFilterWrapper key="amount-filter" />,
        ]}
      />
    </div>
  );
}
