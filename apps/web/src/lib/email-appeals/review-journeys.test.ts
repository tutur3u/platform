/**
 * Drives the real request route, bootstrap service, feedback webhook and flag
 * read against the appeal migration in PGlite.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  db: null as any,
  lookup: vi.fn(),
  send: vi.fn(),
  verify: vi.fn(),
  rpcCalls: [] as string[],
  restRowCap: 1000,
  // One injected fault per RPC name: 'rolled_back' fails before the call runs,
  // 'lost' runs it and then loses the response.
  faults: new Map<string, 'rolled_back' | 'lost'>(),
}));
const sourceBinding = vi.hoisted(() => ({
  grantId: 'reviewed-test',
  sourceAccountId: '111111111111',
  sourceRegion: 'ap-southeast-1',
  accountId: '222222222222',
  region: 'ap-southeast-1',
  identity: 'verify@example.com',
  configurationSet: 'appeal-confirmation',
  ipPool: 'transactional',
  purpose: 'workspace_report_reenable' as const,
  confirmationOrigin: 'https://tuturuuu.com',
}));

vi.mock('@tuturuuu/supabase/next/server', () => {
  const admin = {
    async rpc(name: string, args: Record<string, unknown> = {}) {
      state.rpcCalls.push(name);
      const fault = state.faults.get(name);
      state.faults.delete(name);
      if (fault === 'rolled_back')
        return {
          data: null,
          error: { message: 'canceling statement', code: '57014' },
        };
      const keys = Object.keys(args);
      const call = keys.map((key, index) => `${key} => $${index + 1}`);
      try {
        const { rows } = await state.db.query(
          `SELECT public.${name}(${call.join(',')}) AS result`,
          keys.map((key) => args[key])
        );
        if (fault === 'lost')
          return {
            data: null,
            error: { message: 'TypeError: fetch failed', code: '' },
          };
        return { data: rows[0].result, error: null };
      } catch (error) {
        const { message, code } = error as { message: string; code?: string };
        return { data: null, error: { message, code } };
      }
    },
    // Like PostgREST, never returns more rows than its cap. Rows the query
    // leaves tied come back lowest id first.
    from(table: string) {
      const filters: [string, unknown][] = [];
      const orders: string[] = [];
      let limit = state.restRowCap;
      const run = async () => {
        const where = filters.map(([column], i) => `${column}=$${i + 1}`);
        const { rows } = await state.db.query(
          `SELECT id,ws_id,name,value,created_at::text FROM public.${table} WHERE ${where.join(' AND ')} ORDER BY ${[...orders, 'id ASC'].join(',')} LIMIT ${limit}`,
          filters.map(([, value]) => value)
        );
        return { data: rows, error: null };
      };
      const query = {
        select: () => query,
        eq: (column: string, value: unknown) => {
          filters.push([column, value]);
          return query;
        },
        order: (column: string, options?: { ascending?: boolean }) => {
          const direction = options?.ascending === false ? 'DESC' : 'ASC';
          orders.push(`${column} ${direction}`);
          return query;
        },
        limit: (count: number) => {
          limit = Math.min(count, state.restRowCap);
          return query;
        },
        maybeSingle: async () => ({
          data: (await run()).data[0] ?? null,
          error: null,
        }),
        // oxlint-disable-next-line unicorn/no-thenable -- Supabase builders are thenables.
        then: (
          resolve: (value: unknown) => unknown,
          reject: (reason: unknown) => unknown
        ) => run().then(resolve, reject),
      };
      return query;
    },
  };
  return {
    createAdminClient: async () => admin,
    createClient: async () => admin,
  };
});
vi.mock('@/lib/email-appeals/transport', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/email-appeals/transport')>()),
  getAppealTransport: async () => ({
    binding: sourceBinding,
    lookupSuppression: state.lookup,
    sendConfirmation: state.send,
  }),
}));
vi.mock('@/lib/email-appeals/http', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/email-appeals/http')>()),
  requireAppealAdmin: async () => ({
    ok: true,
    wsId: '00000000-0000-4000-8000-000000000001',
    actorId: '00000000-0000-4000-8000-000000000003',
  }),
}));
vi.mock('@/lib/ses-notifications/sns', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ses-notifications/sns')>()),
  createSnsVerifier: () => state.verify,
}));

import { POST as feedbackWebhook } from '@/app/api/v1/webhooks/email/appeals/route';
import { POST as requestRoute } from '@/app/api/v1/workspaces/[wsId]/email-appeals/route';
import { isEmailAppealsEnabled } from './flag';
import { bootstrapRecipientAppeal } from './service';
import { createAppealStore } from './store';

// The PGlite fixture lives with the database package and is plain JavaScript.
const fixturePath = new URL(
  '../../../../database/scripts/email-blacklist-appeals-fixture.mjs',
  import.meta.url
).pathname;
let f: any;

const clear = {
  status: 'eligible',
  hardBounce: false,
  source: 'clear',
  generation: 'a'.repeat(64),
};

beforeEach(async () => {
  f = await import(/* @vite-ignore */ fixturePath);
  state.db = await f.fixture();
  state.lookup.mockReset().mockResolvedValue(clear);
  state.send.mockReset();
  state.verify.mockReset().mockResolvedValue('valid');
  state.restRowCap = 1000;
  state.faults.clear();
});
afterEach(async () => {
  await state.db.close();
});

const rows = async (sql: string, args: unknown[] = []) =>
  (await state.db.query(sql, args)).rows;
const knownRecipient = (address: string) =>
  state.db.query(
    'INSERT INTO public.workspace_users(ws_id,email) VALUES ($1,$2)',
    [f.ws, address]
  );

describe('flag value', () => {
  it.each([
    [
      'false flag row, earlier true row',
      { value: 'false', legacy: [{ value: 'true' }] },
      false,
    ],
    [
      'true flag row, later false row',
      {
        value: 'true',
        legacy: [{ value: 'false', createdAt: '2099-01-01T00:00:00Z' }],
      },
      true,
    ],
    ['only an earlier true row', { legacy: [{ value: 'true' }] }, false],
    ['true flag row', { value: 'true' }, true],
  ])(
    'the web read and the SQL suppression check agree: %s',
    async (_name, flag, enabled) => {
      await f.setFlag(state.db, flag);
      await state.db.query(
        "INSERT INTO private.email_bounce_complaints(email_hash,event_type,bounce_type) VALUES (private.email_appeal_hash($1),'bounce','hard')",
        [f.email]
      );
      expect(await isEmailAppealsEnabled(f.ws)).toBe(enabled);
      expect(await f.blocked(state.db)).toBe(enabled);
    }
  );

  it('finds the flag when newer secrets fill a capped page', async () => {
    for (let index = 0; index < 3; index++)
      await state.db.query(
        "INSERT INTO public.workspace_secrets(ws_id,name,value,created_at) VALUES ($1,$2,'true',clock_timestamp()+interval '1 day')",
        [f.ws, `OTHER_${index}`]
      );
    await state.db.query(
      "INSERT INTO private.email_bounce_complaints(email_hash,event_type,bounce_type) VALUES (private.email_appeal_hash($1),'bounce','hard')",
      [f.email]
    );
    state.restRowCap = 3;
    expect(await isEmailAppealsEnabled(f.ws)).toBe(true);
    expect(await f.blocked(state.db)).toBe(true);
  });
});

describe('a database without the appeal migrations', () => {
  // The web deploys before the production migration applies.
  it('reads the flag off, refuses appeals and defers feedback', async () => {
    await f.setFlag(state.db);
    await state.db.exec(f.rollback);

    expect(await isEmailAppealsEnabled(f.ws)).toBe(false);
    const created = await requestRoute(
      new Request(
        'https://tuturuuu.com/api/v1/workspaces/personal/email-appeals',
        {
          method: 'POST',
          headers: { origin: 'https://tuturuuu.com' },
          body: JSON.stringify({ email: f.email, reason: 'Repaired inbox.' }),
        }
      ),
      { params: Promise.resolve({ wsId: f.ws }) }
    );
    // This suite stubs the admin gate (and its flag check); the route still
    // refuses once the appeal functions are missing.
    expect(created.ok).toBe(false);

    vi.stubEnv(
      'EMAIL_APPEAL_FEEDBACK_TOPIC_ARNS',
      'arn:aws:sns:ap-southeast-1:222222222222:appeals'
    );
    const feedback = await feedbackWebhook(
      new Request('https://tuturuuu.com/api/v1/webhooks/email/appeals', {
        method: 'POST',
        body: JSON.stringify({
          Type: 'Notification',
          MessageId: 'before-migration',
          TopicArn: 'arn:aws:sns:ap-southeast-1:222222222222:appeals',
          Message: '{}',
          Timestamp: new Date().toISOString(),
          SignatureVersion: '2',
          Signature: 'c2lnbmF0dXJl',
          SigningCertURL:
            'https://sns.ap-southeast-1.amazonaws.com/SimpleNotificationService-0.pem',
        }),
      })
    );
    vi.unstubAllEnvs();
    expect(feedback.status).toBe(503);
    expect(state.send).not.toHaveBeenCalled();
  });
});

describe('request route', () => {
  const create = (email: string) =>
    requestRoute(
      new Request(
        'https://tuturuuu.com/api/v1/workspaces/personal/email-appeals',
        {
          method: 'POST',
          headers: { origin: 'https://tuturuuu.com' },
          body: JSON.stringify({
            email,
            reason: 'The mailbox has been repaired.',
          }),
        }
      ),
      { params: Promise.resolve({ wsId: f.ws }) }
    );
  const appealCount = async () =>
    (await rows('SELECT id FROM private.email_blacklist_appeals')).length;
  const reservationCount = async () =>
    (await rows('SELECT id FROM private.email_appeal_inventory_reservations'))
      .length;

  /** 26 recipients that contain the target address and sort before it. */
  async function crowd() {
    for (let index = 0; index < 26; index++)
      await knownRecipient(`a${String(index).padStart(2, '0')}${f.email}`);
  }

  it('checks exactly the requested address among many that contain it', async () => {
    await f.seed(state.db);
    await crowd();
    const response = await create(f.email);
    expect(response.status).toBe(200);
    expect(state.lookup.mock.calls).toEqual([[f.email]]);
    expect(await reservationCount()).toBe(1);
  });

  it('ignores failed lookups of other addresses', async () => {
    await f.seed(state.db);
    await knownRecipient(`z${f.email}`);
    state.lookup.mockImplementation(async (address: string) =>
      address === f.email ? clear : { status: 'unknown', hardBounce: false }
    );
    expect((await create(f.email)).status).toBe(200);
  });

  it('refreshes a stale provider status for the requested address', async () => {
    await f.seed(state.db);
    await crowd();
    await state.db.exec(
      "UPDATE private.email_appeal_provider_status SET checked_at=clock_timestamp()-interval '11 minutes'"
    );
    expect((await create(f.email)).status).toBe(200);
    expect(await appealCount()).toBe(1);
  });

  it('refuses when the requested address is not observed, even with a fresh row', async () => {
    await f.seed(state.db);
    await crowd();
    state.lookup.mockImplementation(async (address: string) =>
      address === f.email ? { status: 'unknown', hardBounce: false } : clear
    );
    const response = await create(f.email);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'transport_unavailable' });
    expect(await appealCount()).toBe(0);
  });

  it('observes the normalised address for a differently cased request', async () => {
    await f.seed(state.db);
    expect((await create('Blocked@Example.COM')).status).toBe(200);
    expect(state.lookup.mock.calls).toEqual([[f.email]]);
  });

  it('treats a plus tag as its own address', async () => {
    await f.seed(state.db);
    const tagged = 'blocked+news@example.com';
    expect((await create(tagged)).status).toBe(503);
    expect(state.lookup).not.toHaveBeenCalled();

    await f.seed(state.db, tagged);
    state.lookup.mockResolvedValue({ status: 'unknown', hardBounce: false });
    expect((await create(tagged)).status).toBe(503);
    expect(state.lookup.mock.calls).toEqual([[tagged]]);
    expect(await appealCount()).toBe(0);
  });
});

describe('bootstrap against a recovery-account suppression', () => {
  const bootstrap = async (appealId: string) =>
    bootstrapRecipientAppeal(
      { appealId, actorId: f.recipient, email: f.email },
      {
        store: await createAppealStore(),
        key: 'isolated-test-signing-key-32-bytes-minimum',
        getTransport: async () => ({
          binding: sourceBinding,
          lookupSuppression: state.lookup,
          sendConfirmation: state.send,
        }),
        isEnabled: async () => true,
        checkMx: async () => true,
      }
    );

  it('records a known block, reblocks the appeal and sends nothing', async () => {
    await f.seed(state.db);
    const appeal = await f.request(state.db);
    state.lookup.mockResolvedValue({
      status: 'blocked',
      hardBounce: true,
      accountId: sourceBinding.accountId,
      region: sourceBinding.region,
      generation: 'b'.repeat(64),
    });

    expect(await bootstrap(appeal.id)).toEqual({ status: 'unavailable' });

    expect((await f.row(state.db, appeal.id)).status).toBe('reblocked');
    expect(
      await rows(
        "SELECT id FROM private.email_blacklist_appeal_events WHERE appeal_id=$1 AND outcome='provider_status_changed'",
        [appeal.id]
      )
    ).toHaveLength(1);
    const [observed] = await rows(
      'SELECT status FROM private.email_appeal_provider_status WHERE email=$1',
      [f.email]
    );
    expect(observed.status).toMatchObject({
      account_id: sourceBinding.accountId,
      suppressed: true,
      reason: 'BOUNCE',
      provider_generation: 'b'.repeat(64),
    });
    expect(state.send).not.toHaveBeenCalled();
  });

  const recoveryBlock = {
    status: 'blocked',
    hardBounce: true,
    accountId: sourceBinding.accountId,
    region: sourceBinding.region,
    generation: 'b'.repeat(64),
  };
  const outcomes = async (appealId: string) =>
    (
      await rows(
        'SELECT outcome FROM private.email_blacklist_appeal_events WHERE appeal_id=$1 ORDER BY created_at',
        [appealId]
      )
    ).map((event: { outcome: string }) => event.outcome);

  it('reblocks when the same block was already recorded at request time', async () => {
    await f.seed(state.db);
    await f.providerStatus(state.db, f.email, {
      account_id: sourceBinding.accountId,
      region: sourceBinding.region,
      suppressed: true,
      reason: 'BOUNCE',
      provider_generation: 'b'.repeat(64),
    });
    const appeal = await f.request(state.db);
    const before = await f.row(state.db, appeal.id);
    state.lookup.mockResolvedValue(recoveryBlock);

    expect(await bootstrap(appeal.id)).toEqual({ status: 'unavailable' });

    const after = await f.row(state.db, appeal.id);
    expect(after.status).toBe('reblocked');
    expect(after.cooldown_until.getTime()).toBeGreaterThanOrEqual(
      before.cooldown_until.getTime()
    );
    expect(await outcomes(appeal.id)).toEqual([
      'requested',
      'verifying',
      'reblocked',
    ]);
    expect(state.send).not.toHaveBeenCalled();
  });

  it('leaves an appeal that another transaction reblocked during the lookup', async () => {
    await f.seed(state.db);
    const appeal = await f.request(state.db);
    state.lookup.mockImplementation(async () => {
      await state.db.query(
        "INSERT INTO private.email_bounce_complaints(email_hash,event_type,bounce_type) VALUES (private.email_appeal_hash($1),'complaint',null)",
        [f.email]
      );
      return recoveryBlock;
    });

    expect(await bootstrap(appeal.id)).toEqual({ status: 'unavailable' });

    expect((await f.row(state.db, appeal.id)).status).toBe('reblocked');
    expect(await outcomes(appeal.id)).toEqual([
      'requested',
      'verifying',
      'reblocked',
    ]);
    expect(state.send).not.toHaveBeenCalled();
  });

  it('replays a reblock whose response was lost and leaves it reblocked', async () => {
    await f.seed(state.db);
    const appeal = await f.request(state.db);
    state.lookup.mockResolvedValue(recoveryBlock);
    state.faults.set('email_appeal_reblock_claim', 'lost');
    state.rpcCalls.length = 0;

    expect(await bootstrap(appeal.id)).toEqual({ status: 'unavailable' });

    expect((await f.row(state.db, appeal.id)).status).toBe('reblocked');
    expect(await outcomes(appeal.id)).toEqual([
      'requested',
      'verifying',
      'provider_status_changed',
    ]);
    expect(
      state.rpcCalls.filter((name) => name === 'email_appeal_reblock_claim')
    ).toHaveLength(2);
    expect(state.rpcCalls).not.toContain('email_appeal_mark_delivery');
    expect(state.send).not.toHaveBeenCalled();
  });

  it('ends a claim whose reblock rolled back, fenced by its token', async () => {
    await f.seed(state.db);
    const appeal = await f.request(state.db);
    state.lookup.mockResolvedValue(recoveryBlock);
    state.faults.set('email_appeal_reblock_claim', 'rolled_back');
    state.rpcCalls.length = 0;

    await expect(bootstrap(appeal.id)).rejects.toMatchObject({
      code: 'store_unavailable',
    });

    expect((await f.row(state.db, appeal.id)).status).toBe('failed');
    expect(
      state.rpcCalls.filter((name) => name === 'email_appeal_reblock_claim')
    ).toHaveLength(1);
    expect(state.send).not.toHaveBeenCalled();
  });

  it('records nothing for an unknown lookup', async () => {
    await f.seed(state.db);
    const appeal = await f.request(state.db);
    const before = await rows(
      'SELECT * FROM private.email_appeal_provider_status'
    );
    state.lookup.mockResolvedValue({ status: 'unknown', hardBounce: false });

    expect(await bootstrap(appeal.id)).toEqual({ status: 'unavailable' });

    expect((await f.row(state.db, appeal.id)).status).toBe('failed');
    expect(
      await rows('SELECT * FROM private.email_appeal_provider_status')
    ).toEqual(before);
    expect(state.send).not.toHaveBeenCalled();
  });
});

describe('feedback for an operator-released dispatch', () => {
  const topic = 'arn:aws:sns:ap-southeast-1:222222222222:appeals';
  beforeEach(() => {
    vi.stubEnv('EMAIL_APPEAL_FEEDBACK_TOPIC_ARNS', topic);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  /** A released dispatch, then a new grant on a rotated configuration. */
  async function releaseThenRegrant() {
    const db = state.db;
    await f.seed(db);
    const stuck = await f.request(db);
    await f.bootstrap(db, stuck.id);
    await f.claim(db, stuck.id);
    await f.mark(db, stuck.id, 'unknown');
    await db.exec(
      "UPDATE private.email_blacklist_appeals SET created_at=clock_timestamp()-interval '8 days',cooldown_until=clock_timestamp()-interval '1 second',expires_at=clock_timestamp()-interval '1 second',dispatched_at=clock_timestamp()-interval '73 hours'"
    );
    await db.query(
      "WITH released AS (UPDATE private.email_blacklist_appeals SET status='failed' WHERE id=$1 RETURNING id) INSERT INTO private.email_blacklist_appeal_events(appeal_id,outcome) SELECT id,'operator_released' FROM released",
      [stuck.id]
    );
    const rotated = { ...f.binding, configuration_set: 'rotated' };
    await db.query(
      'UPDATE private.email_appeal_transport_control SET binding=$1',
      [rotated]
    );
    const next = await f.request(db, f.email, 'after-release');
    await f.bootstrap(db, next.id);
    await f.claim(db, next.id, rotated);
    await f.mark(db, next.id);
    expect((await f.confirm(db, next.id)).status).toBe('confirmed');
    expect(await f.blocked(db)).toBe(false);
    const dispatchId = (await f.row(db, stuck.id)).dispatch_id;
    return { stuck, next, dispatchId };
  }

  /** Newer dispatches, each on its own configuration set. */
  const addNewerBindings = (count: number) =>
    state.db.query(
      `INSERT INTO private.email_blacklist_appeals(ws_id,email,email_hash,reason,suppression,token_hash,status,dispatched_at,transport_binding,provider_message_id)
       SELECT $1,'filler' || i || '@example.com','filler' || i,'Newer binding filler row','{}'::jsonb,lpad(to_hex(i),64,'0'),'failed',clock_timestamp(),
         jsonb_set($2::jsonb,'{configuration_set}',to_jsonb('rotation-' || i)),'filler-' || i
       FROM generate_series(1,${count}) i`,
      [f.ws, JSON.stringify(f.binding)]
    );

  const complain = (
    appealId: string,
    dispatchId: string,
    wsId = f.ws,
    sourceIdentity = f.binding.identity
  ) =>
    feedbackWebhook(
      new Request('https://tuturuuu.com/api/v1/webhooks/email/appeals', {
        method: 'POST',
        body: JSON.stringify({
          Type: 'Notification',
          MessageId: 'late-complaint',
          TopicArn: topic,
          Message: JSON.stringify({
            eventType: 'Complaint',
            mail: {
              messageId: 'lost-response-message',
              sendingAccountId: f.binding.account_id,
              source: f.binding.identity,
              sourceArn: `arn:aws:ses:${f.binding.region}:${f.binding.account_id}:identity/${sourceIdentity}`,
              destination: [f.email],
              tags: {
                appeal_id: [appealId],
                workspace_id: [wsId],
                appeal_dispatch_id: [dispatchId],
                appeal_dispatch_kind: ['confirmation'],
                'ses:configuration-set': [f.binding.configuration_set],
              },
            },
            complaint: { complainedRecipients: [{ emailAddress: f.email }] },
          }),
          Timestamp: new Date().toISOString(),
          SignatureVersion: '2',
          Signature: 'c2lnbmF0dXJl',
          SigningCertURL:
            'https://sns.ap-southeast-1.amazonaws.com/SimpleNotificationService-0.pem',
        }),
      })
    );

  it.each([
    ['after a configuration rotation', 0],
    ['after 33 newer bindings', 33],
  ])('reaches the dispatch match %s and reblocks', async (_name, newer) => {
    const { stuck, next, dispatchId } = await releaseThenRegrant();
    if (newer) await addNewerBindings(newer);

    const response = await complain(stuck.id, dispatchId);

    expect(await response.json()).toEqual({ status: 'recorded' });
    expect((await f.row(state.db, next.id)).status).toBe('reblocked');
    expect((await f.row(state.db, stuck.id)).status).toBe('failed');
    expect(await f.blocked(state.db)).toBe(true);
    expect(state.send).not.toHaveBeenCalled();
  });

  it('records against the dispatch binding when a newer one differs only in case', async () => {
    const { stuck, next, dispatchId } = await releaseThenRegrant();
    // Same account, region and configuration set; the sender's case changed.
    await state.db.query(
      `INSERT INTO private.email_blacklist_appeals(ws_id,email,email_hash,reason,suppression,token_hash,status,dispatched_at,transport_binding,provider_message_id)
       VALUES ($1,'case@example.com','case','Newer binding filler row','{}'::jsonb,$2,'failed',clock_timestamp()+interval '1 hour',$3,'case-variant')`,
      [
        f.ws,
        'c'.repeat(64),
        JSON.stringify({ ...f.binding, identity: 'Verify@example.com' }),
      ]
    );

    const response = await complain(stuck.id, dispatchId, f.ws, 'example.com');

    expect(await response.json()).toEqual({ status: 'recorded' });
    expect((await f.row(state.db, next.id)).status).toBe('reblocked');
  });

  it('never looks a binding up for a forged signature', async () => {
    const { stuck, next, dispatchId } = await releaseThenRegrant();
    state.verify.mockResolvedValue('invalid');
    state.rpcCalls.length = 0;

    expect((await complain(stuck.id, dispatchId)).status).toBe(401);

    expect(state.rpcCalls).toEqual([]);
    expect((await f.row(state.db, next.id)).status).toBe('confirmed');
  });

  it('answers an unknown dispatch like a stored one that does not match', async () => {
    const { stuck, next, dispatchId } = await releaseThenRegrant();
    await addNewerBindings(33);

    const unknown = await complain(
      stuck.id,
      '00000000-0000-4000-8000-0000000000ff'
    );
    const mismatched = await complain(stuck.id, dispatchId, f.otherWs);

    for (const response of [unknown, mismatched]) {
      expect(response.status).toBe(403);
      expect(await response.json()).toEqual({ status: 'invalid' });
    }
    expect((await f.row(state.db, next.id)).status).toBe('confirmed');
  });
});
