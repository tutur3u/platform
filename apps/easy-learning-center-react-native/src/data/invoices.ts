import {
  type Child,
  FormatError,
  type Invoice,
  invoiceStatus,
  isRecord,
  isZero,
  type Json,
  optionalString,
  parseChild,
  parseInvoice,
  requireDate,
  requireList,
  requireString,
} from './models';
import { type Day, requireDay } from './reports';

export type InvoiceLine = {
  name: string | null;
  unit: string | null;
  /** Decimal strings, like every amount. */
  quantity: string;
  price: string;
  total: string;
};

export type InvoiceDetails = Invoice & {
  /** The center's own invoice number, to quote when asking about it. */
  reference: string;
  description: string | null;
  issuedAt: Date;
  /** Set only when fully paid, and only when the center recorded the day. */
  paidAt: Date | null;
  /** First day of each month the invoice covers. */
  months: Day[];
  classes: string[];
  lines: InvoiceLine[];
  discount: string;
  rounding: string;
  center: {
    name: string | null;
    address: string | null;
    phone: string | null;
  };
};

/** A receipt needs a payment, so a free invoice has none. */
export const hasReceipt = (invoice: Invoice): boolean =>
  invoiceStatus(invoice) === 'paid' && !isZero(invoice.paidAmount);

const decimal = /^-?\d+(?:\.\d+)?$/;

function requireDecimal(json: Json, key: string): string {
  const value = requireString(json, key);
  if (!decimal.test(value)) throw new FormatError(key);
  return value;
}

function requireStrings(json: Json, key: string): string[] {
  const value = json[key];
  if (
    !Array.isArray(value) ||
    !value.every((item): item is string => typeof item === 'string')
  ) {
    throw new FormatError(key);
  }
  return value;
}

export function parseInvoiceDetails(json: Json): {
  child: Child;
  invoice: InvoiceDetails;
} {
  if (!isRecord(json.child)) throw new FormatError('child');
  const { invoice } = json;
  if (!isRecord(invoice)) throw new FormatError('invoice');
  const { center } = invoice;
  if (!isRecord(center)) throw new FormatError('center');
  const summary = parseInvoice(invoice);
  if (!summary) throw new FormatError('amount');
  return {
    child: parseChild(json.child),
    invoice: {
      ...summary,
      reference: requireString(invoice, 'reference'),
      description: optionalString(invoice, 'description'),
      issuedAt: requireDate(invoice, 'issuedAt'),
      paidAt: invoice.paidAt === null ? null : requireDate(invoice, 'paidAt'),
      months: requireStrings(invoice, 'months').map((month) =>
        requireDay({ month }, 'month')
      ),
      classes: requireStrings(invoice, 'classes'),
      lines: requireList(invoice, 'lines').map((line) => ({
        name: optionalString(line, 'name'),
        unit: optionalString(line, 'unit'),
        quantity: requireDecimal(line, 'quantity'),
        price: requireDecimal(line, 'price'),
        total: requireDecimal(line, 'total'),
      })),
      discount: requireDecimal(invoice, 'discount'),
      rounding: requireDecimal(invoice, 'rounding'),
      center: {
        name: optionalString(center, 'name'),
        address: optionalString(center, 'address'),
        phone: optionalString(center, 'phone'),
      },
    },
  };
}
