'use client';

import {
  DOCS_SORTS,
  type DocsFilter,
  type DocsListParams,
  type DocsSort,
} from '@tuturuuu/docs-core/list';
import { LayoutGrid, LayoutList } from '@tuturuuu/icons';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { ToggleGroup, ToggleGroupItem } from '@tuturuuu/ui/toggle-group';
import { useTranslations } from 'next-intl';
import { Suspense } from 'react';
import { DocsSearch } from '../docs-search';

/** Search, then which docs, then order and layout. */
export function DocsToolbar({
  params,
  filters,
  onChange,
}: {
  params: DocsListParams;
  filters: readonly DocsFilter[];
  onChange: (next: Partial<DocsListParams>) => void;
}) {
  const t = useTranslations('docs-list');
  return (
    <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:gap-3">
      <Suspense>
        <DocsSearch />
      </Suspense>
      <div className="-mx-1 min-w-0 overflow-x-auto px-1 py-1 lg:flex-1">
        <ToggleGroup
          aria-label={t('filter_label')}
          className="w-max"
          onValueChange={(value) => {
            if (filters.includes(value as DocsFilter))
              onChange({ filter: value as DocsFilter });
          }}
          type="single"
          value={params.filter}
          variant="segmented"
        >
          {filters.map((filter) => (
            <ToggleGroupItem
              className="pointer-coarse:h-10"
              key={filter}
              value={filter}
            >
              {t(`filter.${filter}`)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <div className="flex items-center gap-2">
        <Select
          onValueChange={(value) => onChange({ sort: value as DocsSort })}
          value={params.sort}
        >
          <SelectTrigger
            aria-label={t('sort_label')}
            className="w-full sm:w-44"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end">
            {DOCS_SORTS.map((sort) => (
              <SelectItem key={sort} value={sort}>
                {t(`sort.${sort}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <ToggleGroup
          aria-label={t('view_label')}
          className="w-max shrink-0"
          onValueChange={(value) => {
            if (value === 'list' || value === 'grid') onChange({ view: value });
          }}
          type="single"
          value={params.view}
          variant="segmented"
        >
          <ToggleGroupItem
            aria-label={t('view.list')}
            className="pointer-coarse:h-10 pointer-coarse:min-w-10"
            value="list"
          >
            <LayoutList className="size-4" />
          </ToggleGroupItem>
          <ToggleGroupItem
            aria-label={t('view.grid')}
            className="pointer-coarse:h-10 pointer-coarse:min-w-10"
            value="grid"
          >
            <LayoutGrid className="size-4" />
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
    </div>
  );
}
