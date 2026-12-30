import type { Locale } from '../../l10n';
import {
  isAmbiguousAmount,
  normalizeAmountInput,
} from '../../logic/finance/amountExpression';
import type {
  HabitComposerConfig,
  HabitFieldSchema,
  HabitTemplateCategory,
  HabitUseCase,
} from '../../logic/habits';

export const HABIT_TRACKER_COLOR_OPTIONS = [
  'BLUE',
  'CYAN',
  'GRAY',
  'GREEN',
  'INDIGO',
  'ORANGE',
  'PINK',
  'PURPLE',
  'RED',
  'YELLOW',
] as const;

export const HABIT_TRACKER_ICON_OPTIONS = [
  'BookOpen',
  'Code2',
  'Droplets',
  'Dumbbell',
  'Flame',
  'Footprints',
  'Repeat',
  'ShieldPlus',
  'SlidersHorizontal',
  'Snowflake',
] as const;

export const DEFAULT_HABIT_COLOR = 'BLUE';
export const DEFAULT_HABIT_ICON = 'Repeat';
export const DEFAULT_HABIT_PRIMARY_METRIC_KEY = 'value';
export const DEFAULT_HABIT_USE_CASE: HabitUseCase = 'generic';
export const DEFAULT_HABIT_TEMPLATE_CATEGORY: HabitTemplateCategory = 'custom';

export const DEFAULT_HABIT_COMPOSER_CONFIG: HabitComposerConfig = {
  unit: null,
  supportedUnits: [],
  suggestedIncrements: [],
  progressVariant: 'ring',
  suggestedExercises: [],
  defaultSets: null,
  defaultReps: null,
  defaultWeightUnit: null,
};

export const DEFAULT_HABIT_INPUT_SCHEMA: readonly HabitFieldSchema[] = [
  {
    key: DEFAULT_HABIT_PRIMARY_METRIC_KEY,
    label: 'Value',
    type: 'number',
    unit: null,
    required: true,
    options: [],
  },
];

export function getTodayIsoDate(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Parses a positive decimal number through the shared reader
 * (`normalizeAmountInput` + `isAmbiguousAmount(normalized, 2)`), accepting
 * both comma and dot decimals and refusing ambiguous 1-vs-1,000 inputs.
 */
export function parseHabitPositiveDecimal(
  raw: string,
  locale: Locale
): number | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || /[+\-*/]/.test(trimmed)) return null;
  const decimal = locale === 'vi' ? ',' : '.';
  const grouping = locale === 'vi' ? '.' : ',';
  const normalized = normalizeAmountInput(trimmed, decimal, grouping);
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(normalized)) return null;
  if (isAmbiguousAmount(normalized, 2)) return null;
  const canonical = normalized.startsWith('.')
    ? `0${normalized}`
    : normalized.endsWith('.')
      ? normalized.slice(0, -1)
      : normalized;
  const value = Number(canonical);
  return Number.isFinite(value) && value > 0 ? value : null;
}

export type QuickAddParseResult =
  | { readonly ok: true; readonly values: readonly number[] }
  | { readonly ok: false };

/**
 * Parses quick-add numbers separated by semicolons, spaces, newlines, or comma-space.
 * Preserves Vietnamese comma decimals such as "0,5" without splitting them into two integers.
 */
export function parseHabitQuickAddList(
  raw: string,
  locale: Locale
): QuickAddParseResult {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { ok: true, values: [] };
  }

  const parts = trimmed
    .split(/[;\n]+|,\s+|\s+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);

  if (parts.length === 0) {
    return { ok: false };
  }

  const parsed: number[] = [];
  for (const part of parts) {
    const single = parseHabitPositiveDecimal(part, locale);
    if (single !== null) {
      parsed.push(single);
      continue;
    }
    if (locale === 'en' && part.includes(',')) {
      const subParts = part.split(',');
      if (subParts.some((sub) => sub.trim().length === 0)) {
        return { ok: false };
      }
      for (const sub of subParts) {
        const subValue = parseHabitPositiveDecimal(sub, locale);
        if (subValue === null) return { ok: false };
        parsed.push(subValue);
      }
      continue;
    }
    return { ok: false };
  }

  const uniqueSorted = Array.from(new Set(parsed)).sort((a, b) => a - b);
  return { ok: true, values: uniqueSorted };
}

export type OptionalIntParseResult =
  | { readonly ok: true; readonly value: number | null }
  | { readonly ok: false };

export function parseHabitOptionalNonNegativeInt(
  raw: string
): OptionalIntParseResult {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { ok: true, value: null };
  }
  if (!/^\d+$/.test(trimmed)) {
    return { ok: false };
  }
  const value = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(value) || value < 0) {
    return { ok: false };
  }
  return { ok: true, value };
}
