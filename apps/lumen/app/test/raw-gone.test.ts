import { afterEach, expect, test } from 'bun:test';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { unlessGone } from '../src/ui/chat-files';
import { rawQuery } from '../src/ui/data-api';

const real = globalThis.fetch;
afterEach(() => { globalThis.fetch = real; });

test('an original that was deleted for good in another window leaves nothing in an open preview', async () => {
  let answer = () => Response.json({ input: { id: 'a', title: 'Payslip.pdf' }, text: 'secret words', reviews: [] });
  globalThis.fetch = (async () => answer()) as unknown as typeof fetch;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const seen = new QueryObserver(client, rawQuery('a'));
  const stop = seen.subscribe(() => {});
  try {
    expect(unlessGone(await seen.refetch())?.input.title).toBe('Payslip.pdf');
    // Lumen cannot be reached for a moment: that is no reason to take it away.
    answer = () => { throw new TypeError('offline'); };
    const away = await seen.refetch();
    expect(away.error).toBeTruthy();
    expect(unlessGone(away)?.text).toBe('secret words');
    answer = () => Response.json({ error: 'not_found' }, { status: 404 });
    const gone = await seen.refetch();
    // The words that were read before are still held here. They must not be shown.
    expect(gone.data?.text).toBe('secret words');
    expect(unlessGone(gone)).toBeUndefined();
  } finally { stop(); client.clear(); }
});
