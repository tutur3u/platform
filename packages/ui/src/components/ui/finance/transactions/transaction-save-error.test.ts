import { describe, expect, it } from 'vitest';
import { transactionSaveError } from './transaction-save-error';

const t = (key: string) => key;

describe('transactionSaveError', () => {
  it('translates a payment that would change currency', () => {
    const error = Object.assign(new Error('server message'), {
      code: 'INVOICE_CURRENCY_CHANGE_NOT_ALLOWED',
    });
    expect(transactionSaveError(error, t)).toBe(
      'transaction-data-table.payment_currency_refused'
    );
  });

  it('keeps the message of other errors', () => {
    expect(transactionSaveError(new Error('server message'), t)).toBe(
      'server message'
    );
    expect(transactionSaveError('offline', t)).toBe(
      'transaction-data-table.error_creating_transaction'
    );
  });
});
