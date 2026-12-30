// Through dispatch, the ledger and the processor. The claim function itself is
// covered by apps/database/supabase/tests/vision-boards.sql.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { dispatchScheduledJobs } from './dispatch';
import { findJob } from './jobs';
import { LedgerCore, localLedger, memoryLedgerStore } from './ledger';
import {
  VISION_CLAIM_LIMIT,
  VISION_MAX_PAGES,
} from './processors/vision-photo-cleanup';

const ID = 'vision-photo-cleanup';
const CRON = '*/30 * * * *';
const T0 = Date.parse('2027-01-08T10:30:00Z');
const env: Record<string, string> = {
  CRON_CONTROL_ENABLED_JOBS: ID,
  VISION_PHOTO_CLEANUP_MODE: 'delete',
  SUPABASE_URL: 'https://database.example.test',
  SUPABASE_SECRET_KEY: 'sb_secret_disposable',
};
const CLAIM = 'POST /rest/v1/rpc/vision_claim_removals';
const REMOVE = 'DELETE /storage/v1/object/workspaces';
const FORGET = 'POST /rest/v1/rpc/vision_forget_removals';
const ALERT = 'POST /rest/v1/rpc/send_root_operator_alert';

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const nameOf = (n: number) =>
  `${uuid(900)}/.tuturuuu/vision/${uuid(n)}-${'a'.repeat(32)}.webp`;
const rows = (count: number) =>
  Array.from({ length: count }, (_, n) => ({ object_key: nameOf(n) }));
const claimed = (value: unknown) => () => Response.json(value);
const done = () => Response.json(1);
const refused = (status: number, code: string) => () =>
  Response.json({ code }, { status });

function harness(...replies: ((core: LedgerCore) => Response)[]) {
  const core = new LedgerCore(memoryLedgerStore().store);
  let call = 0;
  const fetchMock = vi.fn<typeof fetch>(async () => {
    const reply = replies[Math.min(call, replies.length - 1)];
    call += 1;
    if (!reply) throw new Error('No reply');
    return reply(core);
  });
  return {
    run: (configured = env) =>
      dispatchScheduledJobs(CRON, T0, configured, {
        fetch: fetchMock,
        ledger: () => localLedger(core),
        now: () => T0,
        sleep: async () => {
          throw new Error('It must not try again within a slot');
        },
      }),
    bodies: () =>
      fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init?.body))),
    requests: () =>
      fetchMock.mock.calls.map(
        ([url, init]) => `${init?.method} ${new URL(String(url)).pathname}`
      ),
  };
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

it('is a job on an existing schedule', () => {
  expect(findJob(ID)).toMatchObject({ cron: CRON, workerProcessor: ID });
});

it.each([undefined, 'off', 'Delete', ' delete'])(
  'makes no request while the switch is %j',
  async (mode) => {
    const h = harness(claimed([]));
    const configured = { ...env };
    if (mode === undefined) delete configured.VISION_PHOTO_CLEANUP_MODE;
    else configured.VISION_PHOTO_CLEANUP_MODE = mode;
    expect(await h.run(configured)).toMatchObject([
      { outcome: 'ok', detail: { off: 1 } },
    ]);
    expect(h.requests()).toEqual([]);
  }
);

it('ends well while the tables are not there yet', async () => {
  const h = harness(refused(404, 'PGRST202'));
  expect(await h.run()).toMatchObject([
    { outcome: 'ok', detail: { not_ready: 1 } },
  ]);
  expect(h.requests()).toEqual([CLAIM]);
});

it('removes exactly the claimed files, and then forgets them', async () => {
  const h = harness(claimed(rows(3)), done, done);
  expect(await h.run()).toMatchObject([
    { outcome: 'ok', detail: { claimed: 3, removed: 3, pages: 1 } },
  ]);
  expect(h.requests()).toEqual([CLAIM, REMOVE, FORGET]);
  const names = [nameOf(0), nameOf(1), nameOf(2)];
  expect(h.bodies()).toEqual([
    {},
    { prefixes: names },
    { p_object_keys: names },
  ]);
});

it.each([
  `${uuid(900)}/documents/plan.webp`,
  `${uuid(900)}/.tuturuuu/vision/`,
  `${uuid(900)}/.tuturuuu/vision/../../${nameOf(1)}`,
  `${nameOf(1)}/more`,
  `${nameOf(1)}\n`,
  nameOf(1).toUpperCase(),
  '',
  null,
])('removes nothing and tells the operators about %j', async (name) => {
  const h = harness(claimed([...rows(2), { object_key: name }]), done);
  expect(await h.run()).toMatchObject([
    { outcome: 'failed', detail: { removed: 0 } },
  ]);
  expect(h.requests()).toEqual([CLAIM, ALERT]);
  expect(JSON.stringify(h.bodies()[1])).not.toContain('.webp');
});

it('tells the operators about a photo in use on the list', async () => {
  const h = harness(refused(500, '55000'), done);
  expect(await h.run()).toMatchObject([{ outcome: 'failed' }]);
  expect(h.requests()).toEqual([CLAIM, ALERT]);
});

it('keeps the names when the files were not removed', async () => {
  const h = harness(claimed(rows(2)), refused(500, 'x'));
  expect(await h.run()).toMatchObject([
    { outcome: 'failed', detail: { claimed: 2, removed: 0 } },
  ]);
  expect(h.requests()).toEqual([CLAIM, REMOVE]);
});

it('can be stopped between the claim and the removal', async () => {
  const h = harness((core) => {
    core.stop(ID, 'operator');
    return Response.json(rows(2));
  });
  expect(await h.run()).toMatchObject([{ outcome: 'stopped' }]);
  expect(h.requests()).toEqual([CLAIM]);
});

it('has an end in each slot', async () => {
  const page = [claimed(rows(VISION_CLAIM_LIMIT)), done, done];
  const h = harness(
    ...Array.from({ length: VISION_MAX_PAGES + 1 }, () => page).flat()
  );
  expect(await h.run()).toMatchObject([
    { outcome: 'degraded', detail: { pages: VISION_MAX_PAGES, capped: 1 } },
  ]);
  expect(h.requests()).toHaveLength(VISION_MAX_PAGES * 3);
});
