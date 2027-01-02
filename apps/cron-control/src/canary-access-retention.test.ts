// The bounded maintenance call itself is covered by
// cron-history-retention.test.ts and storage-access-audit-retention.test.ts.
import { expect, it, vi } from 'vitest';
import { dispatchScheduledJobs } from './dispatch';
import { LedgerCore, localLedger, memoryLedgerStore } from './ledger';

const ID = 'canary-access-retention';
const NOW = Date.parse('2027-01-02T19:43:00Z');

function run(enabled: string) {
  const core = new LedgerCore(memoryLedgerStore().store);
  const fetchMock = vi.fn<typeof fetch>(async () =>
    Response.json({ invitations: 2, blocks: 1, late: 1001 })
  );
  const result = dispatchScheduledJobs(
    '43 19 * * *',
    NOW,
    {
      CRON_CONTROL_ENABLED_JOBS: enabled,
      SUPABASE_URL: 'https://database.example.test',
      SUPABASE_SECRET_KEY: 'disposable-service-key',
    },
    {
      fetch: fetchMock,
      ledger: () => localLedger(core),
      now: () => NOW,
      sleep: async () => undefined,
    }
  );
  return { fetchMock, result };
}

it('deletes due Canary entries once a day, and only when it is enabled', async () => {
  const off = run('');
  expect(await off.result).toEqual([]);
  expect(off.fetchMock).not.toHaveBeenCalled();

  const on = run(ID);
  expect(await on.result).toEqual([
    {
      attempts: 1,
      id: ID,
      outcome: 'ok',
      detail: { invitations: 2, blocks: 1, late: 1001 },
    },
  ]);
  expect(on.fetchMock).toHaveBeenCalledOnce();
  const [url, request] = on.fetchMock.mock.calls[0] ?? [];
  expect(String(url)).toBe(
    'https://database.example.test/rest/v1/rpc/canary_cleanup'
  );
  expect(request?.body).toBe('{"p_limit":1000}');
});
