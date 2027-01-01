import {
  budgetItem,
  flowItem,
  totalsByCurrency,
  totalsNotice,
  transactionItems,
  walletItem,
} from '../src/connected/finance/financeItems';
import { lastLoaded } from '../src/connected/lastLoaded';
import { shortText } from '../src/connected/shortText';
import type { WalletRow } from '../src/data/finance-api';
import {
  parseBudget,
  parseTransaction,
  parseWallet,
} from '../src/logic/finance/parsers';
import { monthPeriod } from '../src/state/finance-model';
import { transactionJson, walletJson } from './finance-server';

const row = (id: string, extra: object = {}): WalletRow => ({
  ...parseWallet(walletJson(id, extra)),
  limited: false,
});
const wallets = (...rows: WalletRow[]) =>
  rows.map((wallet) => walletItem(wallet, 'en'));

test('totals are exact, and one for each currency', () => {
  const items = wallets(
    row('a', { balance: '0.1' }),
    row('b', { balance: '0.2' }),
    row('c', { balance: '-5000', currency: 'VND' }),
    row('d', { balance: '9007199254740993.01', archived_at: '2026-01-01' })
  );
  expect(totalsByCurrency(items, 'en')).toEqual([
    { currency: 'USD', amount: '9007199254740993.31', note: null },
    { currency: 'VND', amount: '-5000', note: null },
  ]);
});

test('a hidden balance is counted in words, never as zero', () => {
  const hidden = { balance: null, is_balance_hidden: true };
  const items = wallets(
    row('a'),
    row('b', hidden),
    row('c', { ...hidden, currency: 'EUR' })
  );
  expect(items[1]?.balance).toBeNull();
  expect(totalsByCurrency(items, 'en')).toEqual([
    { currency: 'USD', amount: '10.5', note: 'Without 1 hidden balance' },
    { currency: 'EUR', amount: null, note: null },
  ]);
});

test('no totals when an answer may leave wallets out', () => {
  const full = Array.from({ length: 1000 }, (_, id) => row(String(id)));
  expect(totalsByCurrency(wallets(...full), 'en')).toEqual([]);
});

test('an amount without a currency is not shown as an amount', () => {
  const [item] = wallets(row('a', { currency: null }));
  expect(item?.balance).toBe('');
  expect(totalsByCurrency([item!], 'en')).toEqual([]);
});

test('says how many wallets without a currency are not in the totals', () => {
  const none = { currency: null };
  const items = wallets(row('a'), row('b', none), row('c', { currency: ' ' }));
  expect(totalsByCurrency(items, 'en')).toEqual([
    { currency: 'USD', amount: '10.5', note: null },
  ]);
  expect(totalsNotice(items, 'en')).toBe(
    '2 wallets have no currency and are not in the totals.'
  );
  expect(totalsNotice(items.slice(0, 2), 'en')).toBe(
    '1 wallet has no currency and is not in the totals.'
  );
  expect(totalsNotice(items.slice(0, 1), 'en')).toBeNull();
});

test('totals say what they do not cover', () => {
  const totals = {
    currency: 'USD',
    income: '1',
    expense: '2',
    estimated: false,
  };
  expect(flowItem(totals, [row('a')], 'en').note).toBeNull();
  expect(flowItem(totals, undefined, 'en').note).toBe(
    'Covers only transactions you can see.'
  );
  const limited = { ...row('a'), limited: true };
  expect(
    flowItem({ ...totals, estimated: true }, [limited], 'en')
  ).toMatchObject({
    approximate: true,
    note: 'Some amounts are hidden, converted or left out. Covers only transactions you can see.',
  });
});

const items = (...rows: object[]) =>
  transactionItems(
    rows.map((extra, index) =>
      parseTransaction(transactionJson(`x-${index}`, extra))
    ),
    [row('w-1')],
    'en',
    new Date(2026, 0, 15, 12)
  );

test('hidden parts of a transaction are named as hidden', () => {
  const [item] = items({
    amount: null,
    is_amount_confidential: true,
    description: '[CONFIDENTIAL]',
    is_description_confidential: true,
    category: null,
    category_id: null,
    is_category_confidential: true,
  });
  expect(item).toMatchObject({
    amount: null,
    description: 'Confidential description',
    categoryName: 'Confidential category',
  });
});

test('days follow the clock of the phone', () => {
  const at = (day: number, hour: number) => ({
    taken_at: new Date(2026, 0, day, hour).toISOString(),
  });
  const labels = items(at(15, 0), at(14, 23), at(13, 12)).map(
    ({ dateGroupLabel }) => dateGroupLabel
  );
  expect(labels).toEqual(['Today', 'Yesterday', 'January 13, 2026']);
});

test('a transfer keeps both amounts in their own currency', () => {
  const [item] = items({
    amount: '-3.25',
    transfer: {
      linked_transaction_id: 'x-9',
      linked_wallet_id: 'w-2',
      linked_wallet_name: 'Wallet w-2',
      linked_wallet_currency: 'VND',
      linked_amount: '80000',
      is_origin: true,
    },
  });
  expect(item).toMatchObject({
    kind: 'transfer',
    incoming: false,
    amount: '-3.25',
    currency: 'USD',
    destinationAmount: '80000',
    destinationCurrency: 'VND',
  });
});

test('a hidden amount is hidden on both sides of a transfer', () => {
  const [item] = items({
    amount: null,
    is_amount_confidential: true,
    transfer: {
      linked_transaction_id: 'x-9',
      linked_wallet_id: 'w-2',
      linked_wallet_currency: 'USD',
      linked_amount: '80000',
      is_origin: true,
    },
  });
  expect(item).toMatchObject({ amount: null, destinationAmount: null });
});

test('long names and notes are cut, short ones are not', () => {
  const [short, long] = items(
    { description: 'Lunch' },
    { description: 'n'.repeat(6000), category: 'c'.repeat(300) }
  );
  expect(short).toMatchObject({ description: 'Lunch', categoryName: 'Food' });
  expect(long?.description).toBe(`${'n'.repeat(5000)}…`);
  expect(long?.categoryName).toBe(`${'c'.repeat(200)}…`);
  // A character of two halves is kept or left out as a whole.
  expect(shortText('ab\u{1F600}', 3)).toBe('ab…');
});

test('says the time of an earlier load, and the day when it was another', () => {
  const now = new Date(2026, 0, 15, 18);
  const at = (day: number) => new Date(2026, 0, day, 9, 5).getTime();
  expect(lastLoaded(at(15), 'en', now)).toMatch(/^Last updated 9:05\sAM\.$/);
  expect(lastLoaded(at(14), 'en', now)).toMatch(/Jan 14, 2026.*9:05\sAM\.$/);
  expect(lastLoaded(null, 'en', now)).toBeNull();
});

test('a month has all of its days and nothing of the next', () => {
  const { start, end } = monthPeriod(-1, new Date(2026, 2, 31, 9));
  expect(start).toEqual(new Date(2026, 1, 1));
  expect(end).toEqual(new Date(2026, 1, 28, 23, 59, 59, 999));
});

const budgetOf = (extra: object) =>
  parseBudget({
    id: 'b-1',
    ws_id: 'team',
    name: 'Food',
    amount: '100',
    spent: '130.50',
    currency: 'USD',
    period: 'monthly',
    start_date: '2026-01-01',
    end_date: null,
    is_active: true,
    alert_threshold: 80,
    ...extra,
  });

test('a budget over its limit says by how much', () => {
  const item = budgetItem(budgetOf({}), 'en', new Date(2026, 0, 15, 12));
  expect(item).toMatchObject({
    health: 'over',
    limitLabel: '$100.00',
    spentLabel: '$130.50',
    remainingLabel: '$30.50',
  });
});

test('what is left of a budget is the limit less what was spent', () => {
  const left = (amount: string, spent: string, currency: string) =>
    budgetItem(
      budgetOf({ amount, spent, currency }),
      'en',
      new Date(2026, 0, 15, 12)
    ).remainingLabel;
  expect(left('100.50', '0.25', 'USD')).toBe('$100.25');
  expect(left('100.50', '0.25', 'THB')).toBe('THB 100.25');
  expect(left('100000', '1', 'VND')).toBe('99.999 ₫');
});
