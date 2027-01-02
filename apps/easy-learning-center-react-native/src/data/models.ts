/**
 * Models for EASY parent API v1. All text is plain text and is rendered
 * without HTML or links.
 */
export type Json = Record<string, unknown>;

/** A body that does not match the API contract. */
export class FormatError extends Error {
  constructor(readonly field: string) {
    super(`FormatError(${field})`);
    this.name = 'FormatError';
  }
}

export type Child = { id: string; name: string | null };

export type LearningResult = {
  id: string;
  title: string;
  grade: string | null;
  feedback: string | null;
  publishedAt: Date;
};

export type InvoiceStatus = 'paid' | 'partial' | 'unpaid';

export type Invoice = {
  id: string;
  /** Decimal strings in major currency units. */
  amount: string;
  paidAmount: string;
  currency: string;
  publishedAt: Date;
};

export type ChildDetail = {
  child: Child;
  /** Tests and marks. Monthly reports have a list of their own. */
  results: LearningResult[];
  invoices: Invoice[];
  invoicesIncomplete: boolean;
};

export const isRecord = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export function requireString(json: Json, key: string): string {
  const value = json[key];
  if (typeof value === 'string' && value !== '') return value;
  throw new FormatError(key);
}

export function optionalString(json: Json, key: string): string | null {
  const value = json[key];
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') throw new FormatError(key);
  return value.trim() === '' ? null : value;
}

const isoDate = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

export function requireDate(json: Json, key: string): Date {
  const value = requireString(json, key);
  const parsed = new Date(value);
  if (!isoDate.test(value) || Number.isNaN(parsed.getTime())) {
    throw new FormatError(key);
  }
  return parsed;
}

export const optionalDate = (json: Json, key: string): Date | null =>
  json[key] === null ? null : requireDate(json, key);

export function requireList(json: Json, key: string): Json[] {
  const value = json[key];
  if (!Array.isArray(value) || !value.every(isRecord)) {
    throw new FormatError(key);
  }
  return value;
}

export const parseChild = (json: Json): Child => ({
  id: requireString(json, 'id'),
  name: optionalString(json, 'name'),
});

export const parseChildren = (json: Json): Child[] =>
  requireList(json, 'children').map(parseChild);

const parseResult = (json: Json): LearningResult => ({
  id: requireString(json, 'id'),
  title: requireString(json, 'title'),
  grade: optionalString(json, 'grade'),
  feedback: optionalString(json, 'feedback'),
  publishedAt: requireDate(json, 'publishedAt'),
});

const decimal = /^-?\d+(?:\.\d{1,6})?$/;

function parseAmount(json: Json, key: string): string | null {
  const value = json[key];
  if (typeof value === 'string') return decimal.test(value) ? value : null;
  if (value === null || typeof value === 'number') return null;
  throw new FormatError(key);
}

/** Null when an amount cannot be shown exactly; throws on a broken row. */
export function parseInvoice(json: Json): Invoice | null {
  const base = {
    id: requireString(json, 'id'),
    currency: requireString(json, 'currency'),
    publishedAt: requireDate(json, 'publishedAt'),
  };
  const amount = parseAmount(json, 'amount');
  const paidAmount = parseAmount(json, 'paidAmount');
  if (amount === null || paidAmount === null) return null;
  return { ...base, amount, paidAmount };
}

function millionths(value: string): bigint {
  const [whole = '0', fraction = ''] = value.split('.');
  return BigInt(whole + fraction.slice(0, 6).padEnd(6, '0'));
}

/** The exact sum of decimal strings, without trailing zeros. */
export function addAmounts(...values: string[]): string {
  const sum = values.reduce((all, value) => all + millionths(value), BigInt(0));
  const digits = `${sum < BigInt(0) ? -sum : sum}`.padStart(7, '0');
  const fraction = digits.slice(-6).replace(/0+$/, '');
  const whole = digits.slice(0, -6);
  return `${sum < BigInt(0) ? '-' : ''}${whole}${fraction && `.${fraction}`}`;
}

export const negate = (value: string): string =>
  value.startsWith('-') ? value.slice(1) : `-${value}`;

export const isZero = (value: string): boolean =>
  millionths(value) === BigInt(0);

export function invoiceStatus(invoice: Invoice): InvoiceStatus {
  const paid = millionths(invoice.paidAmount);
  if (paid >= millionths(invoice.amount)) return 'paid';
  return paid > BigInt(0) ? 'partial' : 'unpaid';
}

export function parseChildDetail(json: Json): ChildDetail {
  if (!isRecord(json.child)) throw new FormatError('child');
  const incomplete = json.invoicesIncomplete;
  if ('invoicesIncomplete' in json && typeof incomplete !== 'boolean') {
    throw new FormatError('invoicesIncomplete');
  }
  const rows = requireList(json, 'invoices');
  const invoices = rows.map(parseInvoice).filter((invoice) => invoice !== null);
  return {
    child: parseChild(json.child),
    // Only a monthly report has a written result, even when it is blank.
    results: requireList(json, 'results')
      .filter(({ result }) => typeof result !== 'string')
      .map(parseResult),
    invoices,
    invoicesIncomplete: incomplete === true || invoices.length !== rows.length,
  };
}
