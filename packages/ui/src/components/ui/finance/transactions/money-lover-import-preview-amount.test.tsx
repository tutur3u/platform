import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MoneyLoverImportPreviewAmount } from './money-lover-import-preview-amount';

function renderCell(amount: string) {
  return render(
    <table>
      <tbody>
        <tr>
          <MoneyLoverImportPreviewAmount
            row={{ amount, date: '30/11/2026', wallet: 'Cash' }}
            currency="VND"
            areNumbersHidden={false}
            invalidLabel="Invalid"
          />
        </tr>
      </tbody>
    </table>
  );
}

describe('MoneyLoverImportPreviewAmount', () => {
  it('marks an amount the import route rejects as invalid', () => {
    renderCell('-50,000');
    expect(screen.getByRole('cell')).toHaveTextContent('-50,000Invalid');
  });

  it('formats an accepted amount without the invalid marker', () => {
    renderCell('-50000');
    expect(screen.getByRole('cell')).toHaveTextContent(/-50.000/);
    expect(screen.queryByText('Invalid')).not.toBeInTheDocument();
  });
});
