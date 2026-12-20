import { z } from 'zod';
const count = z.number().int().nonnegative();
const totals = z.object({
  total_income: z.number().nonnegative(),
  total_expense: z.number().nonnegative(),
  net_total: z.number(),
});
const row = z.object({
  id: z.guid(),
  taken_at: z.iso.datetime({ offset: true }),
  local_day: z.iso.date(),
  amount: z.number(),
  description: z.string().nullable(),
  category_name: z.string().nullable(),
  one_off: z.boolean(),
  override_flag: z.boolean().nullable().optional(),
});
const currency = z.string().regex(/^[A-Z]{3}$/);
export const financeReportSchema = z.object({
  currency,
  currencies: z.array(currency),
  included: z.boolean(),
  count,
  current: totals.extend({
    data: z
      .array(
        z.object({
          period: z.iso.date(),
          total_income: z.number().nonnegative(),
          total_expense: z.number().nonnegative(),
        })
      )
      .min(1)
      .max(366),
  }),
  prior: totals,
  oneOff: totals.extend({ visible_count: count, count }),
  transfers: z.object({ count, amount: z.number().nonnegative() }),
  categories: z.array(
    z.object({
      category_id: z.guid().nullable(),
      category_name: z.string().nullable(),
      expense: z.number().nonnegative(),
    })
  ),
  recent: z.array(row).max(5),
  capital: z.array(row).max(21),
});
export type FinanceReport = z.infer<typeof financeReportSchema>;
export type FinanceReportRow = z.infer<typeof row>;
