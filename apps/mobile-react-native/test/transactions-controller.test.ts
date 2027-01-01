import { FinanceApi } from '../src/data/finance-api';
import { FinanceModel } from '../src/state/finance-model';
import { TransactionsController } from '../src/state/transactions-controller';
import { json } from './fakes';
import {
  bases,
  FinanceServer,
  offline,
  pageJson,
  transactionJson,
} from './finance-server';

const transfer = {
  linked_transaction_id: 'x-9',
  linked_wallet_id: 'w-2',
  linked_wallet_name: 'Wallet w-2',
  linked_wallet_currency: 'VND',
  linked_amount: '80000',
  is_origin: true,
};

function start(server = new FinanceServer()) {
  const stop = new AbortController();
  const sessionEnded = jest.fn();
  const api = new FinanceApi({
    ...bases,
    token: async () => 'token-1',
    fetch: server.fetch,
  });
  const scope = { signal: stop.signal, sessionEnded };
  const list = new TransactionsController(api, 'team', scope);
  const finance = new FinanceModel(api, 'team', scope);
  const ids = () => list.getSnapshot().rows.map(({ id }) => id);
  return {
    server,
    stop,
    sessionEnded,
    list,
    ids,
    now: list.getSnapshot,
    finance,
  };
}

/** Answers wait until `release`, also those that are asked for only later. */
const held = () => {
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { until: () => released, release: () => release() };
};

test('reads older pages once each and shows no row twice', async () => {
  const { server, list, ids, now } = start();
  server.answers['transactions/infinite'] = (query) =>
    json(
      query.get('cursor')
        ? pageJson([transactionJson('x-2'), transactionJson('x-3')])
        : pageJson([transactionJson('x-1'), transactionJson('x-2')], 'older')
    );
  await list.refresh();
  expect(now().hasMore).toBe(true);
  await Promise.all([list.loadMore(), list.loadMore()]);
  expect(ids()).toEqual(['x-1', 'x-2', 'x-3']);
  expect(now().hasMore).toBe(false);
  expect(server.asked('transactions/infinite')).toHaveLength(2);
  // The totals come from the server, not from the rows on the phone.
  expect(now().totals).toMatchObject({ income: '100' });
});

test('an older page that fails keeps the rows and can be tried again', async () => {
  const { server, list, ids, now } = start();
  let fails = true;
  server.answers['transactions/infinite'] = (query) =>
    !query.get('cursor')
      ? json(pageJson([transactionJson('x-1')], 'older'))
      : fails
        ? offline()
        : json(pageJson([transactionJson('x-2')]));
  await list.refresh();
  await list.loadMore();
  expect(now()).toMatchObject({ more: 'failed', moreFailure: 'offline' });
  expect(ids()).toEqual(['x-1']);
  fails = false;
  await list.loadMore();
  expect(ids()).toEqual(['x-1', 'x-2']);
});

test('a late answer never shows under another filter', async () => {
  const { server, list, ids, now } = start();
  const slow = held();
  server.answers['transactions/infinite'] = async (query) => {
    const search = query.get('q');
    if (search === 'old') await slow.until();
    return json(pageJson([transactionJson(`x-${search}`)]));
  };
  const old = list.setFilter({ search: 'old' });
  await list.setFilter({ search: 'new' });
  slow.release();
  await old;
  expect(ids()).toEqual(['x-new']);

  const next = list.setFilter({ search: 'old' });
  expect(now()).toMatchObject({ rows: [], totals: null, answered: false });
  slow.release();
  await next;
});

test('nothing is shown or asked after the workspace changed', async () => {
  const { server, stop, list, ids, sessionEnded } = start();
  const slow = held();
  server.answers['transactions/infinite'] = async () => {
    await slow.until();
    return json({}, 401);
  };
  const loading = list.refresh();
  stop.abort();
  slow.release();
  await loading;
  expect(ids()).toEqual([]);
  expect(sessionEnded).not.toHaveBeenCalled();
  const { length } = server.requests;
  await list.refresh();
  expect(server.requests).toHaveLength(length);
});

test('a failed reload keeps the rows, a refusal does not', async () => {
  const { server, list, ids, now } = start();
  await list.refresh();
  const { loadedAt } = now();
  expect(loadedAt).not.toBeNull();
  server.answers['transactions/infinite'] = offline;
  await list.refresh();
  expect(ids()).toEqual(['x-1']);
  expect(now().loadedAt).toBe(loadedAt);
  expect(now().failure).toBe('offline');
  server.answers['transactions/infinite'] = () => json({}, 403);
  await list.refresh();
  expect(now()).toMatchObject({
    rows: [],
    totals: null,
    answered: false,
    loadedAt: null,
    failure: 'forbidden',
  });
});

test('totals that fail do not stay from before', async () => {
  const { server, list, ids, now } = start();
  await list.refresh();
  server.answers['transactions/stats'] = () => json({}, 500);
  await list.refresh();
  expect(ids()).toEqual(['x-1']);
  expect(now()).toMatchObject({ totals: null, totalsFailed: true });
});

test('a session that ended is reported', async () => {
  const { server, list, sessionEnded } = start();
  server.answers['transactions/infinite'] = () => json({}, 401);
  server.answers.session = () => json({}, 401);
  await list.refresh();
  expect(sessionEnded).toHaveBeenCalledTimes(1);
});

test('transfers are neither income nor expenses', async () => {
  const { server, list, ids } = start();
  server.answers['transactions/infinite'] = () =>
    json(
      pageJson([transactionJson('x-1'), transactionJson('x-2', { transfer })])
    );
  await list.setFilter({ kind: 'expense' });
  expect(ids()).toEqual(['x-1']);
  const asked = server.asked('transactions/stats').length;
  await list.setFilter({ kind: 'transfer' });
  expect(ids()).toEqual(['x-2']);
  expect(server.asked('transactions/stats')).toHaveLength(asked);
});

test('pages without a match do not read as the end', async () => {
  const { server, list, now } = start();
  let page = 0;
  server.answers['transactions/infinite'] = () =>
    json(pageJson([transactionJson(`x-${++page}`)], `after-${page}`));
  await list.setFilter({ kind: 'transfer' });
  expect(now()).toMatchObject({ rows: [], answered: true, hasMore: true });
  // One request of the person stays a small number of requests to the server.
  expect(server.asked('transactions/infinite')).toHaveLength(5);
});

test('a very long list is read again only when asked', async () => {
  const { server, list, now } = start();
  let page = 0;
  server.answers['transactions/infinite'] = () => {
    page++;
    const rows = Array.from({ length: 50 }, (_, row) =>
      transactionJson(`x-${page}-${row}`)
    );
    return json(pageJson(rows, `after-${page}`));
  };
  await list.refresh();
  for (let i = 0; i < 4; i++) await list.loadMore();
  const { length } = server.requests;
  expect(now().paused).toBe(false);
  await list.refresh(false);
  expect(server.requests).toHaveLength(length);
  expect(now().paused).toBe(true);
  await list.refresh(true);
  expect(server.requests.length).toBeGreaterThan(length);
  expect(now().paused).toBe(false);
});

test('the other side of a transfer goes with the amount it was read with', async () => {
  const { server, list, now, finance } = start();
  server.answers['transactions/infinite'] = () =>
    json(pageJson([transactionJson('x-1', { transfer })]));
  await list.refresh();
  const detail = finance.transaction(now().rows[0]!, now().loadedAt);
  await detail.refresh();
  expect(detail.getSnapshot().value?.transfer?.linkedAmount).toBe('80000');
  server.answers['transactions/one'] = (_, id) =>
    json(transactionJson(id, { amount: '-4' }));
  await detail.refresh();
  expect(detail.getSnapshot().value).toMatchObject({
    amount: '-4',
    transfer: { linkedWalletId: 'w-2', linkedAmount: null },
  });
});
