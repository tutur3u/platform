'use client';

import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { useLocale, useTranslations } from 'next-intl';
import {
  type Filters,
  isFiltered,
  LINKS,
  MARKS,
  NO_FILTERS,
  STATUSES,
} from './class-model';
import { formatMonth } from './days';

// A Select item cannot have an empty value.
const ANY = 'any';

/** Search and filters. What they leave out is not sent. */
export function ClassToolbar({
  canViewScores,
  filters,
  inClass,
  months,
  onChange,
}: {
  canViewScores: boolean;
  filters: Filters;
  inClass: boolean;
  months: string[];
  onChange: (filters: Filters) => void;
}) {
  const t = useTranslations('parent-portal.by_class');
  const locale = useLocale();
  const search = t(inClass ? 'search_students' : 'search_classes');
  const set = (change: Partial<Filters>) => onChange({ ...filters, ...change });
  return (
    <div className="flex flex-wrap items-center gap-2" role="search">
      <Input
        aria-label={search}
        className="min-w-48 flex-1"
        maxLength={100}
        onChange={(event) => set({ search: event.target.value })}
        placeholder={search}
        type="search"
        value={filters.search}
      />
      <Choice
        any={t('month.any')}
        label={t('month.label')}
        onChange={(month) => set({ month })}
        options={months.map((month) => [
          month,
          t('month.of', { month: formatMonth(`${month}-01`, locale) }),
        ])}
        value={filters.month}
      />
      {canViewScores && (
        <Choice
          any={t('marks.any')}
          label={t('marks.label')}
          onChange={(marks) =>
            set({ marks: (marks || 'all') as Filters['marks'] })
          }
          options={MARKS.filter((value) => value !== 'all').map((value) => [
            value,
            t(`marks.only_${value}`),
          ])}
          value={filters.marks === 'all' ? '' : filters.marks}
        />
      )}
      {inClass ? (
        <>
          <Choice
            any={t('status.any')}
            label={t('status.label')}
            onChange={(status) => set({ status: status as Filters['status'] })}
            options={STATUSES.map((value) => [value, t(`status.${value}`)])}
            value={filters.status}
          />
          <Choice
            any={t('link.any')}
            label={t('link.label')}
            onChange={(link) => set({ link: link as Filters['link'] })}
            options={LINKS.map((value) => [value, t(`link.${value}`)])}
            value={filters.link}
          />
        </>
      ) : (
        <Choice
          any={t('class_state.any')}
          label={t('class_state.label')}
          onChange={(classes) =>
            set({ classes: classes as Filters['classes'] })
          }
          options={(['waiting', 'held'] as const).map((value) => [
            value,
            t(`class_state.${value}`),
          ])}
          value={filters.classes}
        />
      )}
      {isFiltered(filters) && (
        <Button onClick={() => onChange(NO_FILTERS)} size="sm" variant="ghost">
          {t('clear_filters')}
        </Button>
      )}
    </div>
  );
}

export function Choice({
  any,
  label,
  onChange,
  options,
  value,
}: {
  any: string;
  label: string;
  onChange: (value: string) => void;
  options: [value: string, label: string][];
  value: string;
}) {
  return (
    <Select
      onValueChange={(next) => onChange(next === ANY ? '' : next)}
      value={value || ANY}
    >
      <SelectTrigger aria-label={label} className="w-auto max-w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ANY}>{any}</SelectItem>
        {options.map(([option, text]) => (
          <SelectItem key={option} value={option}>
            {text}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
