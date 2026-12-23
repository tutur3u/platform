import { Badge } from '@tuturuuu/ui/badge';
import { cn } from '@tuturuuu/utils/format';
import { moneyLoverImportPreviewCell } from './money-lover-import-dialog-utils';

/** Amount cell of the import preview; rows the import would reject are marked. */
export function MoneyLoverImportPreviewAmount({
  row,
  currency,
  areNumbersHidden,
  invalidLabel,
}: {
  row: { amount: string; currency?: string; date: string; wallet: string };
  currency: string;
  areNumbersHidden: boolean;
  invalidLabel: string;
}) {
  const cell = moneyLoverImportPreviewCell(row, currency, areNumbersHidden);

  return (
    <td
      className={cn(
        'p-2.5 text-right font-bold tabular-nums',
        cell.invalid
          ? 'text-muted-foreground'
          : cell.isExpense
            ? 'text-dynamic-red'
            : 'text-dynamic-green'
      )}
    >
      {cell.text}
      {cell.invalid && (
        // oxlint-disable-next-line shadcn/no-restyle -- pin-2c follow-up: design-preserving refactor
        <Badge variant="destructive" className="ml-2 font-medium">
          {invalidLabel}
        </Badge>
      )}
    </td>
  );
}
