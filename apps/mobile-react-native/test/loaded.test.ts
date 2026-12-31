import { ApiError } from '../src/data/account-api';
import { FinanceModel } from '../src/state/finance-model';

test.each(['wallets', 'budgets', 'month'] as const)(
  'an answer for %s after leaving the workspace is dropped',
  async (part) => {
    for (const refused of [false, true]) {
      const stop = new AbortController();
      const sessionEnded = jest.fn();
      let answer = () => {};
      const read = () =>
        new Promise<never>((resolve, reject) => {
          answer = () =>
            refused
              ? reject(new ApiError('signInAgain'))
              : resolve([{ id: 'of-the-earlier-workspace' }] as never);
        });
      const model = new FinanceModel(
        { wallets: read, budgets: read, totals: read } as never,
        'earlier',
        { signal: stop.signal, sessionEnded }
      );
      const loaded = model[part];
      const reading = loaded.refresh();
      const before = loaded.getSnapshot();
      stop.abort();
      answer();
      await reading;
      expect(loaded.getSnapshot()).toBe(before);
      expect(before.value).toBeUndefined();
      expect(sessionEnded).not.toHaveBeenCalled();
    }
  }
);
