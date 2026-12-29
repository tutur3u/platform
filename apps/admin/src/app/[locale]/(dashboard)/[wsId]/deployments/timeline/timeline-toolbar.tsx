'use client';

import {
  TIMELINE_STATUS_FILTERS,
  type TimelineStatusFilter,
} from '@tuturuuu/internal-api/infrastructure';
import { ChevronDown, RefreshCw, X } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@tuturuuu/ui/dropdown-menu';
import { Input } from '@tuturuuu/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { useTranslations } from 'next-intl';
import { hasTimelineFilters, type TimelineFilters } from './timeline-model';

const ALL = '__all__';

export function FacetSelect<T extends string>({
  value,
  options,
  optionLabel = (option) => option,
  label,
  allLabel,
  onChange,
}: {
  value: T | null;
  options: T[];
  optionLabel?: (option: T) => string;
  label: string;
  allLabel: string;
  onChange: (value: T | null) => void;
}) {
  return (
    <Select
      value={value ?? ALL}
      onValueChange={(next) => onChange(next === ALL ? null : (next as T))}
    >
      <SelectTrigger className="w-full sm:w-44" aria-label={label}>
        <SelectValue placeholder={allLabel} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{allLabel}</SelectItem>
        {options.map((option) => (
          <SelectItem key={option} value={option}>
            {optionLabel(option)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** Server-side history filters; every value lives in the URL. */
export function TimelineToolbar({
  filters,
  apps,
  authors,
  refreshing,
  onChange,
  onRefresh,
}: {
  filters: TimelineFilters;
  apps: string[];
  authors: string[];
  refreshing: boolean;
  onChange: (patch: Partial<TimelineFilters>) => void;
  onRefresh: () => void;
}) {
  const t = useTranslations('deployments.timeline');
  const toggleStatus = (status: TimelineStatusFilter, checked: boolean) =>
    onChange({
      status: checked
        ? [...filters.status, status]
        : filters.status.filter((entry) => entry !== status),
    });
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
      <Input
        type="search"
        value={filters.q}
        onChange={(event) => onChange({ q: event.target.value })}
        placeholder={t('filters.search_placeholder')}
        aria-label={t('filters.search')}
        className="w-full sm:w-64"
      />
      <FacetSelect
        value={filters.app}
        options={apps}
        label={t('filters.app')}
        allLabel={t('filters.all_apps')}
        onChange={(app) => onChange({ app })}
      />
      <FacetSelect
        value={filters.author}
        options={authors}
        label={t('filters.author')}
        allLabel={t('filters.all_authors')}
        onChange={(author) => onChange({ author })}
      />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant={filters.status.length ? 'secondary' : 'outline'}
            size="sm"
          >
            {filters.status.length
              ? t('filters.status_count', { count: filters.status.length })
              : t('filters.status')}
            <ChevronDown aria-hidden className="size-3.5 opacity-60" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-52">
          {TIMELINE_STATUS_FILTERS.map((status) => (
            <DropdownMenuCheckboxItem
              key={status}
              checked={filters.status.includes(status)}
              onCheckedChange={(checked) =>
                toggleStatus(status, checked === true)
              }
            >
              {t(`filters.statuses.${status}`)}
            </DropdownMenuCheckboxItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      {hasTimelineFilters(filters) && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() =>
            onChange({ q: '', app: null, author: null, status: [] })
          }
        >
          <X aria-hidden className="size-3.5" />
          {t('filters.clear')}
        </Button>
      )}
      <Button
        variant="ghost"
        size="sm"
        className="sm:ml-auto"
        onClick={onRefresh}
        disabled={refreshing}
        aria-label={t('refresh')}
      >
        <RefreshCw
          aria-hidden
          className={
            refreshing ? 'size-3.5 motion-safe:animate-spin' : 'size-3.5'
          }
        />
      </Button>
    </div>
  );
}
