/**
 * Drives the real request route, bootstrap service, feedback webhook and flag
 * read against the appeal migration in PGlite.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  db: null as any,
  lookup: vi.fn(),
  send: vi.fn(),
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
      const keys = Object.keys(args);
      const call = keys.map((key, index) => `${key} => $${index + 1}`);
      try {
        const { rows } = await state.db.query(
          `SELECT public.${name}(${call.join(',')}) AS result`,
          keys.map((key) => args[key])
        );
        return { data: rows[0].result, error: null };
      } catch (error) {
        const { message, code } = error as { message: string; code?: string };
        return { data: null, error: { message, code } };
      }
    },
    from(table: string) {
      let wsId: unknown;
      const query = {
        select: () => query,
        eq: (_column: string, value: unknown) => {
          wsId = value;
          return query;
        },
        // Ties come back lowest id first, so the reader has to order them.
        order: async () => ({
          data: (
            await state.db.query(
              `SELECT id,ws_id,name,value,created_at::text FROM public.${table} WHERE ws_id=$1 ORDER BY created_at DESC, id ASC`,
              [wsId]
            )
          ).rows,
          error: null,
        }),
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
  createSnsVerifier: () => async () => 'valid',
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
  const early = '2026-01-01T00:00:00Z';
  const late = '2026-01-02T00:00:00Z';
  const lowId = '00000000-0000-4000-8000-0000000000a1';
  const highId = '00000000-0000-4000-8000-0000000000a2';

  it.each([
    ['older true, newer false', 'true', early, 'false', late, false],
    ['older false, newer true', 'false', early, 'true', late, true],
    ['tie, higher id false', 'true', early, 'false', early, false],
    ['tie, higher id true', 'false', early, 'true', early, true],
  ])(
    'the web read and the SQL suppression check agree: %s',
    async (_name, first, firstAt, second, secondAt, enabled) => {
      await f.setFlagRows(state.db, [
        { id: lowId, value: first, createdAt: firstAt },
        { id: highId, value: second, createdAt: secondAt },
      ]);
      await state.db.query(
        "INSERT INTO private.email_bounce_complaints(email_hash,event_type,bounce_type) VALUES (private.email_appeal_hash($1),'bounce','hard')",
        [f.email]
      );
      expect(await isEmailAppealsEnabled(f.ws)).toBe(enabled);
      expect(await f.blocked(state.db)).toBe(enabled);
    }
  );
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

  it('reaches the dispatch match after a configuration rotation and reblocks', async () => {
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

    const response = await feedbackWebhook(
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
              sourceArn: `arn:aws:ses:${f.binding.region}:${f.binding.account_id}:identity/${f.binding.identity}`,
              destination: [f.email],
              tags: {
                appeal_id: [stuck.id],
                workspace_id: [f.ws],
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

    expect(await response.json()).toEqual({ status: 'recorded' });
    expect((await f.row(db, next.id)).status).toBe('reblocked');
    expect((await f.row(db, stuck.id)).status).toBe('failed');
    expect(await f.blocked(db)).toBe(true);
    expect(state.send).not.toHaveBeenCalled();
  });
});
