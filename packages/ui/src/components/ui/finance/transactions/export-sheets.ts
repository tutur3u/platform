import {
  calculateExportSummary,
  separateTransfers,
  type TransactionExportRow,
} from './export-utils';

type Cell = string | number | boolean | null;

/** Columns of the workbook and their widths. New columns go last. */
export const EXPORT_COLUMNS = [
  ['amount', 12],
  ['description', 30],
  ['category', 15],
  ['transaction_type', 12],
  ['wallet', 15],
  ['tags', 25],
  ['taken_at', 20],
  ['created_at', 20],
  ['report_opt_in', 12],
  ['creator_name', 20],
  ['creator_email', 25],
  ['invoice_for_name', 20],
  ['invoice_for_email', 25],
  ['currency', 10],
] as const satisfies readonly (readonly [keyof TransactionExportRow, number])[];

export type ExportSummaryLabels = {
  summary: string;
  totalTransactions: string;
  transfers: string;
  totalIncome: string;
  totalExpenses: string;
  netTotal: string;
  redactedNote: string;
};

function toCells(rows: TransactionExportRow[]): Cell[][] {
  return [
    EXPORT_COLUMNS.map(([key]) => key),
    ...rows.map((row) => EXPORT_COLUMNS.map(([key]) => row[key])),
  ];
}

/**
 * The cells of the workbook. Transfers get a sheet of their own, so that the
 * amounts on the first sheet add up to its summary.
 */
export function buildExportSheets(
  data: TransactionExportRow[],
  labels: ExportSummaryLabels
) {
  const { flows, transfers } = separateTransfers(data);
  const summary = calculateExportSummary(data);
  const transactions = toCells(flows);
  const summaryRow = transactions.length + 1;

  transactions.push(
    [],
    [labels.summary],
    [labels.totalTransactions, summary.totalTransactions]
  );
  if (summary.transferCount > 0) {
    transactions.push([labels.transfers, summary.transferCount]);
  }
  for (const total of summary.totals) {
    const inCurrency = (label: string) =>
      total.currency ? `${label} (${total.currency})` : label;
    transactions.push(
      [inCurrency(labels.totalIncome), total.totalIncome],
      [inCurrency(labels.totalExpenses), total.totalExpense],
      [inCurrency(labels.netTotal), total.netTotal]
    );
  }
  if (summary.hasRedactedAmounts) transactions.push([labels.redactedNote]);

  return {
    transactions,
    summaryRow,
    transfers: transfers.length > 0 ? toCells(transfers) : null,
  };
}
