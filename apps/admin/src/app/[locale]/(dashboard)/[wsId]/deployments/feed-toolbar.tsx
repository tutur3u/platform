'use client';

import {
  DEPLOYMENT_ROW_ENVIRONMENTS,
  DEPLOYMENT_ROW_STATUSES,
  type DeploymentRowStatus,
} from '@tuturuuu/internal-api/infrastructure';
import { ChevronDown, RefreshCw } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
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
import type { ReactNode } from 'react';
import {
  activeFilterCount,
  FEED_RANGES,
  type FeedFilters,
  isEnvironment,
} from './feed-filters';

const ALL = '__all__';

function Chip({
  label,
  value,
  children,
}: {
  label: string;
  value: string | null;
  children: ReactNode;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant={value ? 'secondary' : 'outline'}
          size="sm"
          className="max-w-full"
        >
          <span className="truncate">
            {value ? `${label}: ${value}` : label}
          </span>
          <ChevronDown className="size-3.5 opacity-60" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-80 w-56">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function FeedToolbar({
  filters,
  apps,
  authors,
  refreshing,
  onChange,
  onRefresh,
}: {
  filters: FeedFilters;
  apps: string[];
  authors: string[];
  refreshing: boolean;
  onChange: (patch: Partial<FeedFilters>) => void;
  onRefresh: () => void;
}) {
  const t = useTranslations('deployments.feed');
  const toggleStatus = (status: DeploymentRowStatus, checked: boolean) =>
    onChange({
      statuses: checked
        ? [...filters.statuses, status]
        : filters.statuses.filter((entry) => entry !== status),
    });
  const statusValue =
    filters.statuses.length === 0
      ? null
      : filters.statuses.length === 1 && filters.statuses[0]
        ? t(`statuses.${filters.statuses[0]}`)
        : t('selected_count', { count: filters.statuses.length });

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <Select
          value={filters.app ?? ALL}
          onValueChange={(value) =>
            onChange({ app: value === ALL ? null : value })
          }
        >
          <SelectTrigger
            className="w-full sm:w-56"
            aria-label={t('filters.project')}
          >
            <SelectValue placeholder={t('all_projects')} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t('all_projects')}</SelectItem>
            {apps.map((app) => (
              <SelectItem key={app} value={app}>
                {app}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="min-w-0 flex-1">
          <Input
            type="search"
            value={filters.q}
            onChange={(event) => onChange({ q: event.target.value })}
            placeholder={t('search_placeholder')}
            aria-label={t('search_label')}
          />
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={onRefresh}
          disabled={refreshing}
          className="self-start sm:self-auto"
        >
          <RefreshCw
            aria-hidden
            className={refreshing ? 'size-4 animate-spin' : 'size-4'}
          />
          {t('refresh')}
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Chip
          label={t('filters.environment')}
          value={
            filters.environment
              ? t(`environments.${filters.environment}`)
              : null
          }
        >
          <DropdownMenuRadioGroup
            value={filters.environment ?? ALL}
            onValueChange={(value) =>
              onChange({ environment: isEnvironment(value) ? value : null })
            }
          >
            <DropdownMenuRadioItem value={ALL}>
              {t('filters.any')}
            </DropdownMenuRadioItem>
            {DEPLOYMENT_ROW_ENVIRONMENTS.map((environment) => (
              <DropdownMenuRadioItem key={environment} value={environment}>
                {t(`environments.${environment}`)}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </Chip>
        <Chip label={t('filters.status')} value={statusValue}>
          {DEPLOYMENT_ROW_STATUSES.map((status) => (
            <DropdownMenuCheckboxItem
              key={status}
              checked={filters.statuses.includes(status)}
              onCheckedChange={(checked) => toggleStatus(status, checked)}
              onSelect={(event) => event.preventDefault()}
            >
              {t(`statuses.${status}`)}
            </DropdownMenuCheckboxItem>
          ))}
        </Chip>
        <Chip label={t('filters.author')} value={filters.author}>
          <DropdownMenuRadioGroup
            value={filters.author ?? ALL}
            onValueChange={(value) =>
              onChange({ author: value === ALL ? null : value })
            }
          >
            <DropdownMenuRadioItem value={ALL}>
              {t('filters.any')}
            </DropdownMenuRadioItem>
            {authors.map((author) => (
              <DropdownMenuRadioItem key={author} value={author}>
                {author}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </Chip>
        <Chip
          label={t('filters.time')}
          value={filters.range === 'all' ? null : t(`ranges.${filters.range}`)}
        >
          <DropdownMenuRadioGroup
            value={filters.range}
            onValueChange={(value) => {
              const range = FEED_RANGES.find((entry) => entry === value);
              if (range) onChange({ range });
            }}
          >
            {FEED_RANGES.map((range) => (
              <DropdownMenuRadioItem key={range} value={range}>
                {t(`ranges.${range}`)}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </Chip>
        {activeFilterCount(filters) > 0 && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() =>
              onChange({
                q: '',
                environment: null,
                statuses: [],
                author: null,
                range: 'all',
              })
            }
          >
            {t('clear_filters')}
          </Button>
        )}
      </div>
    </div>
  );
}
