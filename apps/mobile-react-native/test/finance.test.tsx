// The finance feature as a person sees it, over an in-memory server.
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import React from 'react';
import { FinanceFeature } from '../src/connected/finance/FinanceFeature';
import { goBack } from '../src/connected/shell/backSteps';
import type { FeatureProps } from '../src/connected/shell/features';
import { RELOAD_EVERY_MS } from '../src/connected/shell/useReload';
import { KeptAdds } from '../src/data/kept-adds';
import { KeptEntries } from '../src/data/kept-entries';
import { workspaceAccess } from '../src/data/workspace-access';
import type { Locale } from '../src/l10n';
import { ThemeProvider } from '../src/ui';
import { FakeChallenge, json } from './fakes';
import {
  bases,
  type FinanceRoute,
  FinanceServer,
  offline,
  pageJson,
  statsJson,
  transactionJson,
  walletJson,
} from './finance-server';
import { FakeEntry } from './kept-entry';

const press = (id: string) => fireEvent.press(screen.getByTestId(id));
const MASK = '••••••';
let people = 0;

/** Each opening is another person, for whom amounts start hidden. */
async function open(server = new FinanceServer(), locale: Locale = 'en') {
  const stop = new AbortController();
  const sessionEnded = jest.fn();
  const access = (userId: string) =>
    workspaceAccess(
      {
        ...bases,
        calendarBase: 'https://calendar.example.test',
        token: async () => 'token-1',
        fetch: server.fetch,
        challenge: new FakeChallenge(),
        newId: () => 'new',
        keptAdds: new KeptAdds(new FakeEntry()),
        keptEntries: new KeptEntries(new FakeEntry()),
      },
      { userId, signal: stop.signal, sessionEnded }
    );
  const workspace = {
    id: 'team',
    name: 'Team',
    personal: false,
  } as unknown as FeatureProps['workspace'];
  const app = (userId: string) => (
    <ThemeProvider reducedMotion>
      <FinanceFeature
        key={userId}
        workspace={workspace}
        api={access(userId)}
        locale={locale}
      />
    </ThemeProvider>
  );
  await render(app(`user-${++people}`));
  return { server, sessionEnded, app };
}

const back = () => act(async () => void goBack());

test('opens one thing after another, and Back closes them again', async () => {
  const { server } = await open();
  await press('finance-toggle-amounts');
  expect(await screen.findByTestId('finance-total-USD')).toBeOnTheScreen();
  await press('finance-open-wallets');
  await press('wallet-row-w-1');
  expect(await screen.findByText('Food')).toBeOnTheScreen();
  await press('finance-tx-x-1');
  expect(await screen.findByText('Transaction details')).toBeOnTheScreen();
  expect(screen.getByText('Note x-1')).toBeOnTheScreen();
  // The wallet page asks for this wallet only, in the list and in the totals.
  const ofWallet = server.requests.filter(
    ({ query }) => query.get('walletId') === 'w-1'
  );
  expect(ofWallet.map(({ route }) => route).sort()).toEqual([
    'transactions/infinite',
    'transactions/stats',
  ]);
  await back();
  expect(screen.getByTestId('wallet-detail-toggle-amounts')).toBeOnTheScreen();
  await back();
  expect(screen.getByTestId('wallets-search')).toBeOnTheScreen();
  await back();
  expect(screen.getByTestId('finance-open-wallets')).toBeOnTheScreen();
  expect(goBack()).toBe(false);
});

test('offers nothing that changes anything', async () => {
  const { server } = await open();
  await screen.findByTestId('finance-tx-x-1');
  // The tab that filters the list by transfers changes nothing.
  const change = /create|edit|delete|(?<!-kind-tabs-)transfer$|opt-in/;
  // Names only: a list of whole elements cannot be reported by a test worker.
  const changing = () =>
    screen.queryAllByTestId(change).map(({ props }) => props.testID);
  const pages = [
    ['finance-open-wallets', 'wallet-row-w-1', 'finance-tx-x-1'],
    ['finance-recent-all', 'finance-tx-x-1'],
    ['finance-open-categories'],
    ['finance-open-budgets'],
  ];
  expect(changing()).toEqual([]);
  for (const steps of pages) {
    for (const step of steps) {
      await fireEvent.press(await screen.findByTestId(step));
      await act(async () => {});
      expect(changing()).toEqual([]);
    }
    for (const _ of steps) await back();
  }
  expect(new Set(server.requests.map(({ init }) => init.method))).toEqual(
    new Set(['GET'])
  );
});

test('amounts are hidden everywhere until one switch shows them', async () => {
  const budget = {
    id: 'b-1',
    ws_id: 'team',
    name: 'Meals',
    amount: '100',
    spent: '25',
    currency: 'USD',
    period: 'monthly',
    start_date: '2026-01-01',
    end_date: null,
  };
  const { app } = await open(
    new FinanceServer({ 'finance/budgets': () => json([budget]) })
  );
  const pages = [
    [],
    ['finance-open-wallets', 'wallet-row-w-1', 'finance-tx-x-1'],
    ['finance-recent-all'],
    ['finance-open-budgets'],
  ];
  const visit = async (check: () => void) => {
    for (const steps of pages) {
      await act(async () => {});
      check();
      for (const step of steps) {
        await fireEvent.press(await screen.findByTestId(step));
        await act(async () => {});
        check();
      }
      for (const _ of steps) await back();
    }
  };
  const anyAmount = /\d\.\d\d|\$\d/;
  await screen.findByTestId('finance-tx-x-1');
  await visit(() => {
    expect(screen.queryAllByText(anyAmount)).toEqual([]);
    expect(screen.queryAllByLabelText(anyAmount)).toEqual([]);
  });
  await press('finance-toggle-amounts');
  await visit(() => {
    expect(screen.queryAllByText(MASK)).toEqual([]);
    expect(screen.queryAllByText(anyAmount)).not.toEqual([]);
  });
  // Another person on the same phone starts with hidden amounts.
  await screen.rerender(app('somebody-else'));
  await screen.findByTestId('finance-tx-x-1');
  expect(screen.queryAllByText(anyAmount)).toEqual([]);
});

test('what the person may not see is hidden, not zero and not gone', async () => {
  await open(
    new FinanceServer({
      wallets: () =>
        json([
          walletJson('w-1'),
          walletJson('w-2', { balance: null, is_balance_hidden: true }),
          walletJson('w-3', { archived_at: '2026-01-01T00:00:00Z' }),
        ]),
      'transactions/infinite': () =>
        json(
          pageJson([
            transactionJson('x-1', {
              amount: null,
              is_amount_confidential: true,
              description: '[CONFIDENTIAL]',
              is_description_confidential: true,
            }),
          ])
        ),
    })
  );
  await press('finance-toggle-amounts');
  expect(await screen.findByText('Without 1 hidden balance')).toBeOnTheScreen();
  expect(screen.getByLabelText('Wallet w-2, Balance hidden')).toBeOnTheScreen();
  expect(screen.getByLabelText(/^Wallet w-3, Archived/)).toBeOnTheScreen();
  expect(screen.getByText('Hidden amount')).toBeOnTheScreen();
  expect(screen.getByText('Confidential description')).toBeOnTheScreen();
  expect(screen.queryByText(/CONFIDENTIAL|\$0/)).toBeNull();
});

test('the totals say when a wallet has no currency', async () => {
  await open(
    new FinanceServer({
      wallets: () =>
        json([walletJson('w-1'), walletJson('w-2', { currency: null })]),
    })
  );
  expect(await screen.findByTestId('finance-total-USD')).toBeOnTheScreen();
  expect(
    screen.getByText('1 wallet has no currency and is not in the totals.')
  ).toBeOnTheScreen();
});

test('each part of the first page fails and recovers by itself', async () => {
  const server = new FinanceServer({
    'transactions/stats': () => json({}, 500),
    'transactions/infinite': offline,
  });
  await open(server);
  expect(await screen.findByTestId('finance-total-USD')).toBeOnTheScreen();
  expect(screen.getByText(/not available right now/)).toBeOnTheScreen();
  expect(screen.getByText(/You are offline/)).toBeOnTheScreen();
  expect(screen.queryByText('No transactions yet')).toBeNull();
});

test.each([
  ['a failure', () => json({}, 500), /not available right now/],
  ['no answer', offline, /offline/i],
])('%s never looks like an empty list', async (_, answer, text) => {
  await open(
    new FinanceServer({ wallets: answer, 'transactions/infinite': answer })
  );
  expect((await screen.findAllByText(text)).length).toBeGreaterThan(0);
  expect(screen.queryByText(/^No /)).toBeNull();
});

const noRows = () => json([]);
const noTransactions = () => json(pageJson([]));

test.each<[string, FinanceRoute, () => ReturnType<typeof json>, string[]]>([
  ['wallets on the first page', 'wallets', noRows, []],
  ['recent transactions', 'transactions/infinite', noTransactions, []],
  ['wallets', 'wallets', noRows, ['finance-open-wallets']],
  [
    'transactions of a wallet',
    'transactions/infinite',
    noTransactions,
    ['finance-open-wallets', 'wallet-row-w-1'],
  ],
  [
    'transactions',
    'transactions/infinite',
    noTransactions,
    ['finance-recent-all'],
  ],
  [
    'categories',
    'transactions/categories',
    noRows,
    ['finance-open-categories'],
  ],
  ['budgets', 'finance/budgets', noRows, ['finance-open-budgets']],
])('no %s and then a failed reload is told as a failure', async (...given) => {
  const [, route, empty, steps] = given;
  jest.useFakeTimers();
  try {
    const { server } = await open(new FinanceServer({ [route]: empty }));
    await act(async () => {});
    for (const step of steps) {
      await press(step);
      await act(async () => {});
    }
    expect(screen.queryByTestId('screen-error-banner')).toBeNull();
    server.answers[route] = () => json({}, 503);
    await act(async () => {
      await jest.advanceTimersByTimeAsync(RELOAD_EVERY_MS);
    });
    expect(screen.getByTestId('screen-error-banner')).toBeOnTheScreen();
    expect(screen.getByText(/Last updated .*\d/)).toBeOnTheScreen();
    server.answers[route] = empty;
    await fireEvent.press(screen.getByText('Retry'));
    await act(async () => {});
    expect(screen.queryByTestId('screen-error-banner')).toBeNull();
  } finally {
    jest.useRealTimers();
  }
});

test('a part that never loaded can be tried again', async () => {
  const server = new FinanceServer({
    'transactions/stats': () => json({}, 503),
  });
  await open(server);
  expect(
    await screen.findByText('Part of this page could not be loaded.')
  ).toBeOnTheScreen();
  server.answers['transactions/stats'] = () => json(statsJson());
  await fireEvent.press(screen.getByText('Retry'));
  await waitFor(() =>
    expect(screen.queryByTestId('screen-error-banner')).toBeNull()
  );
});

test('a person without access is told so', async () => {
  const refused = () => json({}, 403);
  await open(
    new FinanceServer({
      wallets: () => json([]),
      'transactions/infinite': refused,
      'transactions/stats': refused,
    })
  );
  expect(await screen.findByText('No permission')).toBeOnTheScreen();
});

test('a person who is not a member stays signed in', async () => {
  const outsider = () => json({}, 401);
  const { server, sessionEnded } = await open(
    new FinanceServer({
      wallets: outsider,
      'transactions/infinite': outsider,
      'transactions/stats': outsider,
    })
  );
  expect(
    await screen.findByText(
      "You don't have access to finance in this workspace."
    )
  ).toBeOnTheScreen();
  await waitFor(() =>
    expect(server.asked('session').length).toBeGreaterThan(0)
  );
  await act(async () => {});
  expect(sessionEnded).not.toHaveBeenCalled();
});

test('no wallets reads as none that the person can see', async () => {
  await open(
    new FinanceServer({
      wallets: () => json([]),
      'transactions/infinite': () => json(pageJson([])),
    })
  );
  expect(await screen.findByText('No wallets you can see')).toBeOnTheScreen();
  expect(screen.getByText('No transactions yet')).toBeOnTheScreen();
});

test('a session that ended leads to signing in again', async () => {
  const { sessionEnded } = await open(
    new FinanceServer({ wallets: () => json({ code: 'MFA_REQUIRED' }, 403) })
  );
  await waitFor(() => expect(sessionEnded).toHaveBeenCalled());
});

test('filters ask the server, for the list and its totals alike', async () => {
  const { server } = await open();
  await fireEvent.press(await screen.findByTestId('finance-recent-all'));
  await screen.findByTestId('finance-tx-x-1');
  await press('tx-filter-period');
  await fireEvent.press(screen.getByLabelText('Last month'));
  await act(async () => {});
  await press('tx-filter-category');
  await fireEvent.press(screen.getByLabelText('Food'));
  await act(async () => {});
  await fireEvent.changeText(screen.getByTestId('tx-list-search'), ' lunch ');
  await waitFor(() =>
    expect(server.asked('transactions/infinite').at(-1)?.query.get('q')).toBe(
      'lunch'
    )
  );
  const list = server.asked('transactions/infinite').at(-1)!.query;
  const totals = server.asked('transactions/stats').at(-1)!.query;
  const { limit, ...asked } = Object.fromEntries(list);
  expect(limit).toBe('50');
  expect(asked).toEqual(Object.fromEntries(totals));
  expect(asked).toMatchObject({ categoryIds: 'c-1', q: 'lunch' });
  const start = new Date(asked.start!);
  expect([start.getDate(), start.getHours()]).toEqual([1, 0]);
});

test('a search without a match is not an empty wallet', async () => {
  await open(
    new FinanceServer({
      'transactions/infinite': (query) =>
        json(pageJson(query.get('q') ? [] : [transactionJson('x-1')])),
    })
  );
  await fireEvent.press(await screen.findByTestId('finance-recent-all'));
  await screen.findByTestId('finance-tx-x-1');
  await fireEvent.changeText(screen.getByTestId('tx-list-search'), 'nothing');
  expect(await screen.findByText('No matching transactions')).toBeOnTheScreen();
  expect(screen.getByTestId('tx-list-search').props.value).toBe('nothing');
});

test('reads in Vietnamese', async () => {
  await open(new FinanceServer({ wallets: () => json([]) }), 'vi');
  expect(await screen.findByText('Tài chính')).toBeOnTheScreen();
  expect(
    await screen.findByText('Không có ví nào bạn được xem')
  ).toBeOnTheScreen();
});
