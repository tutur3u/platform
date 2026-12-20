import {
  buildDateInTimezone,
  getDatePartsInTimezone,
} from '@tuturuuu/utils/task-date-timezone';
import type { TransactionFormProps } from './form-types';

const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function startOfDayInTimezone(date: Date, timezone?: string | null) {
  const resolvedTimezone = timezone || 'auto';
  const parts = getDatePartsInTimezone(date, resolvedTimezone);

  return buildDateInTimezone(
    parts.year,
    parts.month,
    parts.day,
    0,
    0,
    resolvedTimezone
  );
}

function parseDateOnlyInTimezone(value: string, timezone?: string | null) {
  const [year, month, day] = value.split('-').map(Number);

  if (!year || !month || !day)
    return startOfDayInTimezone(new Date(), timezone);

  return buildDateInTimezone(year, month, day, 0, 0, timezone || 'auto');
}

export function resolveInitialTakenAt({
  data,
  initialIsTransfer,
  initialTransaction,
  initialTransfer,
  timezone,
}: Pick<
  TransactionFormProps,
  'data' | 'initialTransaction' | 'initialTransfer' | 'timezone'
> & {
  initialIsTransfer: boolean;
}) {
  const existingTakenAt = data?.taken_at;

  if (existingTakenAt) {
    const isDateOnly =
      typeof existingTakenAt === 'string' &&
      DATE_ONLY_PATTERN.test(existingTakenAt);

    return {
      date: isDateOnly
        ? parseDateOnlyInTimezone(existingTakenAt, timezone)
        : new Date(existingTakenAt),
      includeTime: !!data?.id,
    };
  }

  const initialTakenAt = initialIsTransfer
    ? initialTransfer?.taken_at
    : initialTransaction?.taken_at;

  return {
    date: initialTakenAt ?? new Date(),
    includeTime: true,
  };
}
