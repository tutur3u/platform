import { isValidTimezone } from '@tuturuuu/utils/timezone';

/** The workspace's time zone, or undefined when it has not chosen one. */
export function getChosenTimezone(
  timezone: string | null | undefined
): string | undefined {
  const zone = timezone?.trim();
  return zone && zone !== 'auto' && isValidTimezone(zone) ? zone : undefined;
}

function parseDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

/** Without a chosen time zone, the day is read where the code runs. */
export function formatInvoiceTemplateDate(
  value: string | null | undefined,
  locale: string,
  timezone?: string | null
): string | null {
  const date = parseDate(value);
  if (!date) return null;
  return new Intl.DateTimeFormat(locale, {
    day: '2-digit',
    month: '2-digit',
    timeZone: getChosenTimezone(timezone),
    year: 'numeric',
  }).format(date);
}

/** 'DD/MM/YYYY, HH:mm:ss', the format of the invoice list. */
export function formatInvoiceTime(
  value: string | null | undefined,
  timezone?: string | null
): string | null {
  const date = parseDate(value);
  if (!date) return null;
  return new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
    minute: '2-digit',
    month: '2-digit',
    second: '2-digit',
    timeZone: getChosenTimezone(timezone),
    year: 'numeric',
  }).format(date);
}
