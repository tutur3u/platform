import { render, screen, waitFor } from '@testing-library/react';
import type { ColumnDef } from '@tuturuuu/ui/custom/tables/data-table';
import { beforeEach, describe, expect, it } from 'vitest';
import { transactionCategoryColumns } from './columns';

const t = (key: string) => key;

function CategoryAmountCell({ amount }: { amount?: number }) {
  const columns = transactionCategoryColumns({
    t,
    namespace: 'transaction-category-data-table',
    extraData: {
      currency: 'USD',
    },
  });
  const amountColumn = columns.find(
    (column) =>
      (column as ColumnDef<Record<string, unknown>> & { accessorKey?: string })
        .accessorKey === 'amount'
  );

  if (typeof amountColumn?.cell !== 'function') return null;

  return (
    <>
      {amountColumn.cell({
        row: {
          original: {
            amount,
            is_expense: true,
          },
        },
      } as never)}
    </>
  );
}

function CategoryCountCell({ count }: { count?: number }) {
  const columns = transactionCategoryColumns({
    t,
    namespace: 'transaction-category-data-table',
    extraData: {
      currency: 'USD',
    },
  });
  const countColumn = columns.find(
    (column) =>
      (column as ColumnDef<Record<string, unknown>> & { accessorKey?: string })
        .accessorKey === 'transaction_count'
  );

  if (typeof countColumn?.cell !== 'function') return null;

  return (
    <>
      {countColumn.cell({
        row: {
          original: { transaction_count: count },
        },
      } as never)}
    </>
  );
}

describe('transactionCategoryColumns', () => {
  beforeEach(() => {
    document.cookie =
      'finance-confidential-mode=;expires=Thu, 01 Jan 1970 00:00:00 GMT;path=/;Secure';
  });

  it('masks the total amount column when finance numbers are globally hidden', () => {
    document.cookie = 'finance-confidential-mode=true;path=/;Secure';

    render(<CategoryAmountCell amount={123} />);

    expect(screen.getByText('•••••')).toBeVisible();
    expect(screen.queryByText(/\$123/)).not.toBeInTheDocument();
  });

  it('shows the total amount column when finance numbers are globally visible', async () => {
    document.cookie = 'finance-confidential-mode=false;path=/;Secure';

    render(<CategoryAmountCell amount={123} />);

    await waitFor(() => expect(screen.getByText(/\$123/)).toBeVisible());
    expect(screen.queryByText('•••••')).not.toBeInTheDocument();
  });

  it('masks the transaction count column when finance numbers are globally hidden', () => {
    document.cookie = 'finance-confidential-mode=true;path=/;Secure';

    render(<CategoryCountCell count={1234} />);

    expect(screen.getByText('•••••')).toBeVisible();
    expect(screen.queryByText('1,234')).not.toBeInTheDocument();
  });

  it('shows the transaction count column when finance numbers are globally visible', async () => {
    document.cookie = 'finance-confidential-mode=false;path=/;Secure';

    render(<CategoryCountCell count={1234} />);

    await waitFor(() => expect(screen.getByText('1,234')).toBeVisible());
    expect(screen.queryByText('•••••')).not.toBeInTheDocument();
  });

  it.each([
    ['amount', <CategoryAmountCell key="amount" />],
    ['count', <CategoryCountCell key="count" />],
  ])('does not show a zero when the %s is not available', async (_, cell) => {
    document.cookie = 'finance-confidential-mode=false;path=/;Secure';

    const { container } = render(cell);

    await waitFor(() =>
      expect(container).toHaveTextContent(
        'transaction-category-data-table.not_available'
      )
    );
    expect(container).not.toHaveTextContent('0');
  });

  it('shows a real zero', async () => {
    document.cookie = 'finance-confidential-mode=false;path=/;Secure';

    render(<CategoryAmountCell amount={0} />);

    await waitFor(() => expect(screen.getByText('$0')).toBeVisible());
  });
});
