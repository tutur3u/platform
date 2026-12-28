import { useMemo } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useI18n } from '../i18n';
import { useDates } from '../components/date-text';
import type { Column, ColumnFilter } from './explorer-query';
import { useShortDates } from '../routes/explorer/values';

/** Changes a part of the address's search. Opening something adds a step to go back to; the rest does not. */
export function useSearchPart<Search extends object>() {
  const navigate = useNavigate();
  return (part: Partial<Search>, step = false) => void navigate({ to: '.', search: (before: object) => ({ ...before, ...part }), replace: !step });
}

/** What a column's values and filters are called on screen. */
export function useColumnWords() {
  const { t } = useI18n();
  const dates = useDates();
  const { month } = useShortDates();
  return useMemo(() => {
    const value = <Row>(column: Column<Row>, item: string) => item === '' ? t('ex.noValue')
      : column.options?.find((option) => option.value.toLowerCase() === item.toLowerCase())?.label ?? column.name?.(item)
        ?? (column.kind === 'date' ? dates.exact(item) : item);
    return {
      value,
      group: <Row>(column: Column<Row>, key: string) => column.kind === 'date' && key ? month(key)
        : column.kind === 'relation' && key ? key.split(',').map((id) => value(column, id)).join(', ') : value(column, key),
      filter: <Row>(column: Column<Row>, { in: chosen, from, to, text }: ColumnFilter) => {
        const side = (item: string) => value(column, item);
        const parts = [
          chosen?.length ? chosen.length > 2 ? t('ex.valuesMore', { first: value(column, chosen[0]!), n: chosen.length - 1 }) : chosen.map(side).join(', ') : '',
          from && to ? `${side(from)} – ${side(to)}` : from ? t('ex.fromValue', { value: side(from) }) : to ? t('ex.toValue', { value: side(to) }) : '',
          text ? `“${text}”` : '',
        ];
        return parts.filter(Boolean).join(' · ');
      },
    };
  }, [t, dates, month]);
}
