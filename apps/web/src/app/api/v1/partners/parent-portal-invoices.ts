import { z } from 'zod';

/**
 * One invoice of one child, as private.read_partner_parent_invoice returns it.
 * Strict on purpose: a column added in SQL never reaches a family before it is
 * reviewed here. Money stays decimal text so nothing is rounded on the way.
 */
const text = z.string().nullable();
const decimal = z.string().regex(/^-?\d+(?:\.\d+)?$/u);
const instant = z.iso.datetime({ offset: true });
const child = z.strictObject({ id: z.uuid(), name: text });

/** What the invoice is for. Staff preview the same shape. */
const details = {
  reference: z.uuid(),
  description: text,
  issuedAt: instant,
  /** Set only when the invoice is fully paid. */
  paidAt: instant.nullable(),
  months: z.array(z.iso.date()).max(60),
  classes: z.array(z.string()).max(50),
  lines: z
    .array(
      z.strictObject({
        name: text,
        unit: text,
        quantity: decimal,
        price: decimal,
        total: decimal,
      })
    )
    .max(200),
  discount: decimal,
  rounding: decimal,
  center: z.strictObject({ name: text, address: text, phone: text }),
};
export const invoiceDetails = z.strictObject(details);

const single = z.strictObject({
  child,
  invoice: z
    .strictObject({
      ...details,
      id: z.uuid(),
      publishedAt: instant,
      amount: decimal,
      paidAmount: decimal,
      currency: z.string().regex(/^[A-Z]{3}$/u),
    })
    .nullable(),
});
const missing = z.strictObject({ child: z.null() });

/**
 * The body to send, `null` when the child or invoice is not readable by this
 * parent. Throws when the data does not match the contract.
 */
export function parseParentInvoice(
  data: unknown,
  childId: string,
  invoiceId: string
) {
  if (missing.safeParse(data).success) return null;
  const body = single.parse(data);
  if (body.child.id !== childId) throw new Error('parent_invoice_child');
  if (!body.invoice) return null;
  if (body.invoice.id !== invoiceId) throw new Error('parent_invoice_id');
  return body;
}
