import type { Transaction } from '@tuturuuu/types/primitives/Transaction';
import { describe, expect, it } from 'vitest';
import en from '../../../../../../../apps/finance/messages/en.json';
import vi from '../../../../../../../apps/finance/messages/vi.json';
import { getDeleteWarningKey } from './delete-warning';

type Messages = Record<string, Record<string, string>>;

const transfer = { transfer: {} } as Transaction;

function warning(messages: unknown, transaction?: Transaction) {
  const [group = '', key = ''] = getDeleteWarningKey(transaction).split('.');
  return (messages as Messages)[group]?.[key];
}

describe('delete warning', () => {
  it.each([
    ['en', en, 'debt or loan', 'cannot be undone', 'other wallet'],
    ['vi', vi, 'nợ hoặc cho vay', 'không thể hoàn tác', 'ví còn lại'],
  ])('says in %s what is lost', (_locale, messages, debt, undo, otherSide) => {
    expect(warning(messages)).toContain(debt);
    expect(warning(messages)).toContain(undo);
    expect(warning(messages, transfer)).toContain(debt);
    expect(warning(messages, transfer)).toContain(undo);
    expect(warning(messages, transfer)).toContain(otherSide);
  });
});
