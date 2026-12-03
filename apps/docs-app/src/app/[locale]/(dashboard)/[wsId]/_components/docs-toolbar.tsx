'use client';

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
import {
  DOCS_FILTERS,
  DOCS_SORTS,
  type DocsFilter,
  type DocsListParams,
  type DocsSort,
} from '../_lib/document-list-view';
import { DocsSearch } from './docs-search';

/** Search, then who and what, then order and layout. */
export function DocsToolbar({
  params,
  onChange,
}: {
  params: DocsListParams;
  onChange: (next: Partial<DocsListParams>) => void;
}) {
  const t = useTranslations('docs-home');
  return (
    <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:gap-3">
      <Suspense>
        <DocsSearch />
      </Suspense>
      <div className="-mx-1 min-w-0 overflow-x-auto px-1 py-1 lg:flex-1">
        <ToggleGroup
          aria-label={t('filter_label')}
          className="w-max justify-start"
          onValueChange={(value) => {
            if (DOCS_FILTERS.includes(value as DocsFilter))
              onChange({ filter: value as DocsFilter });
          }}
          size="sm"
          type="single"
          value={params.filter}
          variant="default"
        >
          {DOCS_FILTERS.map((filter) => (
            <ToggleGroupItem
              className="pointer-coarse:h-11"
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
          size="sm"
          type="single"
          value={params.view}
          variant="default"
        >
          <ToggleGroupItem
            aria-label={t('view.list')}
            className="pointer-coarse:h-11 pointer-coarse:min-w-11"
            value="list"
          >
            <LayoutList className="size-4" />
          </ToggleGroupItem>
          <ToggleGroupItem
            aria-label={t('view.grid')}
            className="pointer-coarse:h-11 pointer-coarse:min-w-11"
            value="grid"
          >
            <LayoutGrid className="size-4" />
          </ToggleGroupItem>
        </ToggleGroup>
      </div>
    </div>
  );
}
