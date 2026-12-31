// Shared JSON model readers and color normalization.

export type JsonRecord = Readonly<Record<string, unknown>>;

export function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function expectRecord(value: unknown, label: string): JsonRecord {
  if (!isRecord(value)) {
    throw new Error(`Expected JSON object for ${label}`);
  }
  return value;
}

export function asNullableString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

export function asTrimmedString(value: unknown): string | null {
  return typeof value === 'string' ? value.trim() : null;
}

export function asNonEmptyTrimmedString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function asRequiredString(value: unknown, field: string): string {
  if (typeof value !== 'string') {
    throw new Error(`Expected string for ${field}`);
  }
  return value;
}

export function requireStringField(
  obj: JsonRecord,
  key: string,
  context: string
): string {
  const raw = obj[key];
  if (typeof raw !== 'string') {
    throw new Error(
      `${context}: required field "${key}" is missing or invalid`
    );
  }
  return raw;
}

export function requireNonEmptyTrimmedString(
  obj: JsonRecord,
  key: string,
  context: string
): string {
  const raw = obj[key];
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new Error(
      `${context}: required field "${key}" is missing or invalid`
    );
  }
  return raw.trim();
}

export function requireNonEmptyRawString(
  obj: JsonRecord,
  key: string,
  context: string
): string {
  const raw = obj[key];
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new Error(`${context}: missing or empty required field "${key}"`);
  }
  return raw;
}

export function asStringOrDefault(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

export function asNullableBoolean(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null;
}

export function asBooleanOrDefault(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

export function asNullableNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  return null;
}

/** Strict integer reader: truncates finite JSON numbers; rejects strings. */
export function asNullableInt(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.trunc(value);
  }
  return null;
}

/** Flexible integer reader: accepts finite JSON numbers and safe integer strings (e.g. Postgres bigint). */
export function asFlexibleInt(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.trunc(value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^[+-]?\d+$/.test(trimmed)) {
      const parsed = Number.parseInt(trimmed, 10);
      return Number.isSafeInteger(parsed) ? parsed : null;
    }
  }
  return null;
}

export function asNumberFromNumOrString(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.length === 0) return null;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function asUniqueIdList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const normalized = item.trim();
    if (normalized.length > 0 && !seen.has(normalized)) {
      seen.add(normalized);
      result.push(normalized);
    }
  }
  return result;
}

/**
 * Normalizes a numeric or decimal-string JSON field into a canonical plain decimal
 * string without exponential notation or floating-point rounding drift.
 */
export function asNullableDecimalString(value: unknown): string | null {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^[+-]?\d+(?:\.\d+)?$/.test(trimmed)) {
      return normalizeSignedDecimalLiteral(trimmed);
    }
    return null;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    if (Object.is(value, -0) || value === 0) {
      return '0';
    }
    const raw = value.toString();
    if (!/[eE]/.test(raw)) {
      return normalizeSignedDecimalLiteral(raw);
    }
    return expandExponentialToDecimal(raw);
  }
  return null;
}

function normalizeSignedDecimalLiteral(raw: string): string {
  const negative = raw.startsWith('-');
  const unsigned =
    raw.startsWith('-') || raw.startsWith('+') ? raw.slice(1) : raw;
  const dot = unsigned.indexOf('.');
  const rawInt = dot === -1 ? unsigned : unsigned.slice(0, dot);
  const rawFrac = dot === -1 ? '' : unsigned.slice(dot + 1);
  const intPart = rawInt.replace(/^0+(?=\d)/, '') || '0';
  let fracEnd = rawFrac.length;
  while (rawFrac[fracEnd - 1] === '0') fracEnd -= 1;
  const fracPart = rawFrac.slice(0, fracEnd);
  const isZero = intPart === '0' && fracPart.length === 0;
  const sign = negative && !isZero ? '-' : '';
  return fracPart.length > 0
    ? `${sign}${intPart}.${fracPart}`
    : `${sign}${intPart}`;
}

function expandExponentialToDecimal(raw: string): string {
  const negative = raw.startsWith('-');
  const unsigned = negative ? raw.slice(1) : raw;
  const [mantissa = '0', expPart = '0'] = unsigned.split(/[eE]/);
  const exp = Number.parseInt(expPart, 10);
  const [mInt = '0', mFrac = ''] = mantissa.split('.');
  const digits = mInt + mFrac;
  const point = mInt.length + exp;

  let expanded: string;
  if (point <= 0) {
    expanded = `0.${'0'.repeat(-point)}${digits}`;
  } else if (point >= digits.length) {
    expanded = `${digits}${'0'.repeat(point - digits.length)}`;
  } else {
    expanded = `${digits.slice(0, point)}.${digits.slice(point)}`;
  }
  return normalizeSignedDecimalLiteral(negative ? `-${expanded}` : expanded);
}

/** Validates and normalizes a 6- or 8-digit hex color string to `#RRGGBB`. */
export function normalizeHexColor(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  const value = trimmed.startsWith('#') ? trimmed.slice(1) : trimmed;
  if (value.length !== 6 && value.length !== 8) return null;
  if (!/^[0-9a-fA-F]+$/.test(value)) return null;
  const rgb = value.length === 8 ? value.slice(2) : value;
  return `#${rgb.toUpperCase()}`;
}
