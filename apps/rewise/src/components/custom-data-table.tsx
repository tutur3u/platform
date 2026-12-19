'use client';

import type { RowData } from '@tanstack/react-table';
import {
  DataTable,
  type DataTableProps,
} from '@tuturuuu/ui/custom/tables/data-table';
import useSearchParams from '@tuturuuu/ui/hooks/useSearchParams';
import { useRouter } from '@tuturuuu/start-bridge/next/navigation';
import { useTranslations } from 'next-intl';
import { Suspense } from 'react';

export function CustomDataTable<TData extends RowData, TValue>({
  namespace,
  ...props
}: DataTableProps<TData, TValue>) {
  const t = useTranslations();
  const router = useRouter();
  const searchParams = useSearchParams();

  const pageSize = Number(searchParams.get('pageSize') || 10);
  const page = Number(searchParams.get('page') || 0);
  const pageIndex = page > 0 ? page - 1 : 0;

  return (
    <Suspense fallback={null}>
      <DataTable
        t={t}
        namespace={namespace}
        pageIndex={pageIndex || 0}
        pageSize={pageSize || 10}
        onRefresh={() => router.refresh()}
        defaultQuery={searchParams.getSingle('q', '')}
        onSearch={(query: string) =>
          query
            ? searchParams.set({ q: query, page: '1' })
            : searchParams.reset()
        }
        setParams={(params) => searchParams.set(params)}
        resetParams={() => searchParams.reset()}
        isFiltered={!searchParams.isEmpty}
        newObjectTitle={t('common.create')}
        {...props}
      />
    </Suspense>
  );
}
