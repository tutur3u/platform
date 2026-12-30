export type FormatterLocale = 'en' | 'vi';

export type MessageValue = string | number | Date;

export type MessageParams = Readonly<Record<string, MessageValue | undefined>>;

export type PluralCategory = 'zero' | 'one' | 'two' | 'few' | 'many' | 'other';

export type NumberFormatStyle = 'decimal' | 'integer' | 'percent';

export type DateTimeFormatStyle = 'short' | 'medium' | 'long' | 'full';

interface BranchRange {
  readonly start: number;
  readonly end: number;
}

const pluralRulesCache = new Map<FormatterLocale, Intl.PluralRules | null>();

function getPluralRules(locale: FormatterLocale): Intl.PluralRules | null {
  const cached = pluralRulesCache.get(locale);
  if (cached !== undefined) {
    return cached;
  }

  let rules: Intl.PluralRules | null = null;
  if (typeof Intl !== 'undefined' && typeof Intl.PluralRules === 'function') {
    try {
      rules = new Intl.PluralRules(locale);
    } catch {
      rules = null;
    }
  }

  pluralRulesCache.set(locale, rules);
  return rules;
}

export function resolvePluralCategory(
  locale: FormatterLocale,
  value: number
): PluralCategory {
  const rules = getPluralRules(locale);
  if (rules !== null) {
    return rules.select(value);
  }
  // CLDR cardinal fallback when Intl.PluralRules is unavailable in the runtime.
  if (locale === 'vi') {
    return 'other';
  }
  return value === 1 ? 'one' : 'other';
}

function isIcuQuoteStart(
  nextChar: string | undefined,
  allowHash: boolean
): boolean {
  return (
    nextChar === '{' || nextChar === '}' || (allowHash && nextChar === '#')
  );
}

function findMatchingBrace(
  source: string,
  openIndex: number,
  limit: number,
  allowHash: boolean
): number {
  let depth = 0;
  let inQuotes = false;

  for (let i = openIndex; i < limit; i += 1) {
    const ch = source[i];
    if (ch === "'") {
      const next = i + 1 < limit ? source[i + 1] : undefined;
      if (next === "'") {
        i += 1;
        continue;
      }
      if (inQuotes) {
        inQuotes = false;
        continue;
      }
      if (isIcuQuoteStart(next, allowHash)) {
        inQuotes = true;
        continue;
      }
    }

    if (inQuotes) {
      continue;
    }

    if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return i;
      }
    }
  }

  return -1;
}

function findNextTopLevelComma(
  source: string,
  start: number,
  limit: number
): number {
  let depth = 0;
  for (let i = start; i < limit; i += 1) {
    const ch = source[i];
    if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
    } else if (ch === ',' && depth === 0) {
      return i;
    }
  }
  return -1;
}

function parseBranches(
  source: string,
  start: number,
  limit: number,
  allowOffset: boolean
): { offset: number; branches: Map<string, BranchRange> } | null {
  let i = start;
  let offset = 0;
  const branches = new Map<string, BranchRange>();

  const skipWhitespace = (): void => {
    while (i < limit && /\s/.test(source[i] ?? '')) {
      i += 1;
    }
  };

  skipWhitespace();

  if (allowOffset && source.slice(i, i + 7) === 'offset:') {
    i += 7;
    const numStart = i;
    while (i < limit && /[0-9]/.test(source[i] ?? '')) {
      i += 1;
    }
    const parsedOffset = Number.parseInt(source.slice(numStart, i), 10);
    if (!Number.isNaN(parsedOffset)) {
      offset = parsedOffset;
    }
    skipWhitespace();
  }

  while (i < limit) {
    skipWhitespace();
    if (i >= limit) {
      break;
    }

    const keyStart = i;
    while (i < limit) {
      const ch = source[i];
      if (ch === '{' || ch === '}' || /\s/.test(ch ?? '')) {
        break;
      }
      i += 1;
    }

    const selector = source.slice(keyStart, i).trim();
    if (selector.length === 0) {
      return null;
    }

    skipWhitespace();
    if (i >= limit || source[i] !== '{') {
      return null;
    }

    const branchEnd = findMatchingBrace(source, i, limit, allowOffset);
    if (branchEnd === -1) {
      return null;
    }

    branches.set(selector, { start: i + 1, end: branchEnd });
    i = branchEnd + 1;
  }

  return { offset, branches };
}

function formatNumberValue(
  value: number,
  locale: FormatterLocale,
  rawStyle: string
): string {
  const style = rawStyle.trim();
  const options: Intl.NumberFormatOptions =
    style === 'integer'
      ? { maximumFractionDigits: 0 }
      : style === 'percent'
        ? { style: 'percent' }
        : {};

  if (typeof Intl !== 'undefined' && typeof Intl.NumberFormat === 'function') {
    try {
      return new Intl.NumberFormat(locale, options).format(value);
    } catch {
      // Fall through to deterministic numeric fallback.
    }
  }

  if (style === 'percent') {
    return `${Math.round(value * 100)}%`;
  }
  if (style === 'integer') {
    return String(Math.round(value));
  }
  return String(value);
}

function toValidDate(value: MessageValue | undefined): Date | null {
  if (value === undefined) {
    return null;
  }
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function resolveDateTimeStyle(
  rawStyle: string,
  fallback: DateTimeFormatStyle
): DateTimeFormatStyle {
  switch (rawStyle.trim()) {
    case 'short':
      return 'short';
    case 'medium':
      return 'medium';
    case 'long':
      return 'long';
    case 'full':
      return 'full';
    default:
      return fallback;
  }
}

function formatDateTimeValue(
  date: Date,
  locale: FormatterLocale,
  kind: 'date' | 'time',
  rawStyle: string
): string {
  const style = resolveDateTimeStyle(
    rawStyle,
    kind === 'date' ? 'medium' : 'short'
  );
  const options: Intl.DateTimeFormatOptions =
    kind === 'date' ? { dateStyle: style } : { timeStyle: style };

  if (
    typeof Intl !== 'undefined' &&
    typeof Intl.DateTimeFormat === 'function'
  ) {
    try {
      return new Intl.DateTimeFormat(locale, options).format(date);
    } catch {
      // Fall through to ISO fallback if locale data is missing.
    }
  }

  return date.toISOString();
}

function evaluateExpression(
  source: string,
  openIndex: number,
  closeIndex: number,
  params: MessageParams,
  locale: FormatterLocale,
  pluralValue: number | undefined
): string {
  const rawToken = source.slice(openIndex, closeIndex + 1);
  const firstComma = findNextTopLevelComma(source, openIndex + 1, closeIndex);

  if (firstComma === -1) {
    const name = source.slice(openIndex + 1, closeIndex).trim();
    const value = params[name];
    if (value === undefined) {
      return rawToken;
    }
    if (value instanceof Date) {
      return formatDateTimeValue(value, locale, 'date', 'medium');
    }
    return String(value);
  }

  const name = source.slice(openIndex + 1, firstComma).trim();
  const secondComma = findNextTopLevelComma(source, firstComma + 1, closeIndex);
  const kind = (
    secondComma === -1
      ? source.slice(firstComma + 1, closeIndex)
      : source.slice(firstComma + 1, secondComma)
  ).trim();
  const restStart = secondComma === -1 ? closeIndex : secondComma + 1;
  const value = params[name];

  if (kind === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return rawToken;
    }
    const style = secondComma === -1 ? '' : source.slice(restStart, closeIndex);
    return formatNumberValue(value, locale, style);
  }

  if (kind === 'date' || kind === 'time') {
    const date = toValidDate(value);
    if (date === null) {
      return rawToken;
    }
    const style = secondComma === -1 ? '' : source.slice(restStart, closeIndex);
    return formatDateTimeValue(date, locale, kind, style);
  }

  if (kind === 'plural') {
    if (
      secondComma === -1 ||
      typeof value !== 'number' ||
      !Number.isFinite(value)
    ) {
      return rawToken;
    }
    const parsed = parseBranches(source, restStart, closeIndex, true);
    if (parsed === null) {
      return rawToken;
    }

    // ICU exact matches (=0, =1, ...) always take precedence over CLDR categories.
    const exactMatch = parsed.branches.get(`=${value}`);
    const adjusted = value - parsed.offset;
    const branch =
      exactMatch ??
      parsed.branches.get(resolvePluralCategory(locale, adjusted)) ??
      parsed.branches.get('other');

    if (branch === undefined) {
      return rawToken;
    }

    return evaluateSegment(
      source,
      branch.start,
      branch.end,
      params,
      locale,
      adjusted
    );
  }

  if (kind === 'select') {
    if (secondComma === -1 || value === undefined) {
      return rawToken;
    }
    const parsed = parseBranches(source, restStart, closeIndex, false);
    if (parsed === null) {
      return rawToken;
    }

    const key = value instanceof Date ? value.toISOString() : String(value);
    const branch = parsed.branches.get(key) ?? parsed.branches.get('other');
    if (branch === undefined) {
      return rawToken;
    }

    return evaluateSegment(
      source,
      branch.start,
      branch.end,
      params,
      locale,
      pluralValue
    );
  }

  return rawToken;
}

function evaluateSegment(
  source: string,
  start: number,
  limit: number,
  params: MessageParams,
  locale: FormatterLocale,
  pluralValue: number | undefined
): string {
  const allowHash = pluralValue !== undefined;
  let output = '';
  let inQuotes = false;

  for (let i = start; i < limit; i += 1) {
    const ch = source[i] ?? '';

    if (ch === "'") {
      const next = i + 1 < limit ? source[i + 1] : undefined;
      if (next === "'") {
        output += "'";
        i += 1;
        continue;
      }
      if (inQuotes) {
        inQuotes = false;
        continue;
      }
      if (isIcuQuoteStart(next, allowHash)) {
        inQuotes = true;
        continue;
      }
      output += "'";
      continue;
    }

    if (inQuotes) {
      output += ch;
      continue;
    }

    if (ch === '#' && pluralValue !== undefined) {
      output += formatNumberValue(pluralValue, locale, 'decimal');
      continue;
    }

    if (ch === '{') {
      const closeIndex = findMatchingBrace(source, i, limit, allowHash);
      if (closeIndex === -1) {
        output += '{';
        continue;
      }
      output += evaluateExpression(
        source,
        i,
        closeIndex,
        params,
        locale,
        pluralValue
      );
      i = closeIndex;
      continue;
    }

    output += ch;
  }

  return output;
}

/**
 * Formats an ICU-style localization template with typed parameter values.
 * Supports simple placeholders, plural, select, number, date, and time tokens
 * without external runtime dependencies.
 */
export function formatMessage(
  template: string,
  params: MessageParams = {},
  locale: FormatterLocale = 'en'
): string {
  if (!template.includes('{') && !template.includes("'")) {
    return template;
  }
  return evaluateSegment(
    template,
    0,
    template.length,
    params,
    locale,
    undefined
  );
}
