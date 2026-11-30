import {
  AlertCircle,
  FileSpreadsheet,
  FolderOpen,
  Wallet,
} from '@tuturuuu/icons';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import { countInvalidMoneyLoverRows } from './money-lover-import-dialog-utils';

interface MoneyLoverImportStatsRow {
  amount: string;
  category: string;
  date: string;
  wallet: string;
}

/**
 * Totals for every parsed row of the file (not only the previewed ones),
 * including how many rows the import route would reject.
 */
export function MoneyLoverImportStats({
  rows,
}: {
  rows: readonly MoneyLoverImportStatsRow[];
}) {
  const t = useTranslations();
  const invalidRows = useMemo(() => countInvalidMoneyLoverRows(rows), [rows]);

  return (
    <>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="flex items-center gap-3 rounded-lg border bg-linear-to-br from-dynamic-blue/5 to-dynamic-blue/10 p-4">
          <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-background shadow-sm">
            <FileSpreadsheet className="h-5 w-5 text-dynamic-blue" />
          </div>
          <div>
            <p className="font-medium text-muted-foreground text-xs">
              {t('money-lover-import.transactions')}
            </p>
            <p className="font-bold text-xl tabular-nums">
              {rows.length.toLocaleString()}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3 rounded-lg border bg-linear-to-br from-dynamic-purple/5 to-dynamic-purple/10 p-4">
          <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-background shadow-sm">
            <FolderOpen className="h-5 w-5 text-dynamic-purple" />
          </div>
          <div>
            <p className="font-medium text-muted-foreground text-xs">
              {t('money-lover-import.categories')}
            </p>
            <p className="font-bold text-xl tabular-nums">
              {new Set(rows.map((row) => row.category)).size.toLocaleString()}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3 rounded-lg border bg-linear-to-br from-dynamic-green/5 to-dynamic-green/10 p-4">
          <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-background shadow-sm">
            <Wallet className="h-5 w-5 text-dynamic-green" />
          </div>
          <div>
            <p className="font-medium text-muted-foreground text-xs">
              {t('money-lover-import.wallets')}
            </p>
            <p className="font-bold text-xl tabular-nums">
              {new Set(rows.map((row) => row.wallet)).size.toLocaleString()}
            </p>
          </div>
        </div>
      </div>

      {invalidRows > 0 && (
        <div
          role="status"
          className="flex items-start gap-2 rounded-lg border border-dynamic-red/20 bg-dynamic-red/5 p-3"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-dynamic-red" />
          <p className="text-dynamic-red text-sm">
            {t('money-lover-import.invalid_rows_count', {
              count: invalidRows,
            })}
          </p>
        </div>
      )}
    </>
  );
}
