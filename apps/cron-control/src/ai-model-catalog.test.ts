import { expect, it, vi } from 'vitest';
import { dispatchScheduledJobs } from './dispatch';
import { findJob, maxAttempts } from './jobs';
import { LedgerCore, localLedger, memoryLedgerStore } from './ledger';

const ID = 'ai-model-catalog-sync';
const CRON = '43 19 * * *';
const SLOT = Date.parse('2026-11-29T19:43:00Z');
const lease = '852d7fa5-0770-4ca5-a227-faea84274610';

function harness() {
  const { store } = memoryLedgerStore();
  let core = new LedgerCore(store);
  const env = {
    CRON_CONTROL_ENABLED_JOBS: ID,
    SUPABASE_URL: 'https://database.example.test',
    SUPABASE_SECRET_KEY: 'fixture-database',
    AI_GATEWAY_API_KEY: 'fixture-gateway',
  };
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    if (new URL(String(input)).hostname === 'ai-gateway.vercel.sh') {
      expect(new Headers(init?.headers).get('authorization')).toBe(
        'Bearer fixture-gateway'
      );
      return Response.json({
        object: 'list',
        data: [
          {
            id: 'google/model',
            name: 'Model',
            owned_by: 'google',
            type: 'language',
            pricing: {},
          },
        ],
      });
    }
    expect(new Headers(init?.headers).get('apikey')).toBe('fixture-database');
    const { p_action } = JSON.parse(String(init?.body));
    return Response.json(
      p_action === 'begin'
        ? { status: 'ready', runId: lease }
        : { status: 'succeeded', synced: 1, new: 1 }
    );
  });
  return {
    core: () => core,
    fetch,
    restart: () => {
      core = new LedgerCore(store);
    },
    run: (enabled = ID) =>
      dispatchScheduledJobs(
        CRON,
        SLOT,
        { ...env, CRON_CONTROL_ENABLED_JOBS: enabled },
        {
          fetch,
          ledger: () => localLedger(core),
          now: () => SLOT,
          sleep: async () => {
            throw new Error('Catalog job must have no dispatch retry');
          },
        }
      ),
  };
}

it('has one daily slot and no dispatch retry, and stays off without admission', async () => {
  const job = findJob(ID);
  expect(job?.cron).toBe(CRON);
  expect(job && maxAttempts(job)).toBe(1);
  const h = harness();
  expect(await h.run('')).toEqual([]);
  expect(h.fetch).not.toHaveBeenCalled();
});

it('issues two DB RPCs and one Vercel list call, then deduplicates the slot after restart', async () => {
  const h = harness();
  expect(await h.run()).toMatchObject([
    { id: ID, outcome: 'ok', detail: { synced: 1, inserted: 1 } },
  ]);
  expect(h.fetch).toHaveBeenCalledTimes(3);
  h.restart();
  expect(await h.run()).toMatchObject([
    { outcome: 'skipped', reason: 'duplicate' },
  ]);
  expect(h.fetch).toHaveBeenCalledTimes(3);
});

it('preserves the scheduler kill switch across restart without any network calls', async () => {
  const h = harness();
  h.core().stop(ID, 'fixture');
  h.restart();
  expect(await h.run()).toMatchObject([
    { outcome: 'skipped', reason: 'stopped' },
  ]);
  expect(h.fetch).not.toHaveBeenCalled();
});
