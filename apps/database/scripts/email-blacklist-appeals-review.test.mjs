import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import {
  binding,
  blocked,
  bootstrap,
  claim,
  claims,
  confirm,
  email,
  fixture,
  hash,
  mark,
  providerGeneration,
  providerStatus,
  request,
  result,
  row,
  seed,
  send,
  setFlag,
  ws,
  actor,
} from './email-blacklist-appeals-fixture.mjs';

const pending = 'pending@example.com';
const historyOnly = 'history-only@example.com';
const early = '2026-01-01T00:00:00Z';
const late = '2026-01-02T00:00:00Z';

const addBounce = (db, address, eventType, bounceType, age) =>
  db.query(
    'INSERT INTO private.email_bounce_complaints(email_hash,event_type,bounce_type,created_at) VALUES (private.email_appeal_hash($1),$2,$3,clock_timestamp()-$4::interval)',
    [address, eventType, bounceType, age]
  );

const statusOf = async (db, address) =>
  (
    await result(
      db,
      'SELECT public.email_appeal_block_statuses($1,$2) result',
      [ws, [address]]
    )
  )[0].is_blocked;

/** A confirmed grant for one address and a claimed dispatch for another. */
async function grantAndDispatch(db) {
  await seed(db);
  const granted = await request(db);
  await send(db, granted.id);
  await confirm(db, granted.id);
  await seed(db, pending);
  const dispatching = await request(db, pending, 'pending-token');
  assert.equal((await bootstrap(db, dispatching.id)).status, 'verifying');
  assert.equal((await claim(db, dispatching.id)).status, 'dispatching');
  return { granted, dispatching };
}

const authorizeDispatch = async (db, id) => {
  const appeal = await row(db, id);
  return result(
    db,
    'SELECT public.email_appeal_authorize_dispatch($1,$2,$3,$4,$5,$6,$7) result',
    [
      id,
      ws,
      appeal.email,
      appeal.suppression.fingerprint,
      providerGeneration,
      binding,
      appeal.dispatch_id,
    ]
  );
};
const reportGrant = (db) =>
  result(db, 'SELECT public.email_appeal_report_grant($1,$2) result', [
    ws,
    email,
  ]);

// Only the flag row the feature wrote decides. A row that predates the flag
// migration is never read as the flag, whatever its value or age.
const flagCases = [
  {
    name: 'a false flag row beside an earlier true row',
    flag: { value: 'false', legacy: [{ value: 'true', createdAt: early }] },
    enabled: false,
  },
  {
    name: 'a true flag row beside a later false row',
    flag: { value: 'true', legacy: [{ value: 'false', createdAt: late }] },
    enabled: true,
  },
  {
    name: 'only an earlier true row',
    flag: { legacy: [{ value: 'true', createdAt: early }] },
    enabled: false,
  },
  {
    name: 'only an earlier non-boolean row',
    flag: { legacy: [{ value: 'yes', createdAt: early }] },
    enabled: false,
  },
  {
    name: 'a true flag row',
    flag: { value: 'true' },
    enabled: true,
  },
];

for (const scenario of flagCases) {
  test(`the flag row decides every SQL check: ${scenario.name}`, async () => {
    const db = await fixture();
    try {
      const { dispatching } = await grantAndDispatch(db);
      await db.query(
        'INSERT INTO public.workspace_users(ws_id,email) VALUES ($1,$2)',
        [ws, historyOnly]
      );
      await addBounce(db, historyOnly, 'bounce', 'hard', '1 hour');
      await setFlag(db, scenario.flag);

      assert.equal(await statusOf(db, historyOnly), scenario.enabled);
      assert.equal(
        await authorizeDispatch(db, dispatching.id),
        scenario.enabled
      );
      assert.equal((await reportGrant(db)) !== null, scenario.enabled);
    } finally {
      await db.close();
    }
  });
}

test('the flag row decides bootstrap, delivery claim and confirmation', async () => {
  const db = await fixture();
  try {
    await seed(db);
    const sent = await request(db);
    await send(db, sent.id);
    await seed(db, pending);
    const verifying = await request(db, pending, 'pending-token');
    await bootstrap(db, verifying.id);
    await seed(db, 'waiting@example.com');
    const waiting = await request(db, 'waiting@example.com', 'waiting-token');
    await setFlag(db, flagCases[0].flag);

    assert.equal((await confirm(db, sent.id)).status, 'unavailable');
    assert.equal((await claim(db, verifying.id)).status, 'invalid');
    assert.equal((await row(db, verifying.id)).status, 'failed');
    assert.equal((await bootstrap(db, waiting.id)).status, 'unavailable');
  } finally {
    await db.close();
  }
});

test('an older hard bounce then a newer delivery agrees in every flag-on check', async () => {
  const db = await fixture();
  try {
    await db.query(
      'INSERT INTO public.workspace_users(ws_id,email) VALUES ($1,$2)',
      [ws, historyOnly]
    );
    await addBounce(db, historyOnly, 'bounce', 'hard', '2 days');
    await addBounce(db, email, 'bounce', 'hard', '2 days');
    await addBounce(db, pending, 'bounce', 'hard', '2 days');
    const { dispatching } = await grantAndDispatch(db);
    for (const address of [historyOnly, email, pending])
      await addBounce(db, address, 'delivery', null, '1 hour');

    assert.equal(await statusOf(db, historyOnly), true);
    assert.equal(await statusOf(db, email), false);
    assert.equal(await authorizeDispatch(db, dispatching.id), true);
    assert.notEqual(await reportGrant(db), null);
  } finally {
    await db.close();
  }
});

test('an older delivery then a newer hard bounce blocks', async () => {
  const db = await fixture();
  try {
    const { dispatching } = await grantAndDispatch(db);
    for (const address of [email, pending]) {
      await addBounce(db, address, 'delivery', null, '2 days');
      await addBounce(db, address, 'bounce', 'hard', '0 seconds');
    }

    assert.equal(await statusOf(db, email), true);
    assert.equal(await authorizeDispatch(db, dispatching.id), false);
    assert.equal(await reportGrant(db), null);
  } finally {
    await db.close();
  }
});

test('an exact candidate lookup reserves one check for the requested address only', async () => {
  const db = await fixture();
  try {
    await seed(db);
    for (let index = 0; index < 26; index++)
      await db.query(
        'INSERT INTO public.workspace_users(ws_id,email) VALUES ($1,$2)',
        [ws, `a${String(index).padStart(2, '0')}${email}`]
      );
    const exact = (search) =>
      result(
        db,
        'SELECT public.email_appeal_recipient_candidates($1,$2,$3,0,1,true) result',
        [ws, actor, search]
      );
    const reservations = async () =>
      (
        await db.query(
          'SELECT id FROM private.email_appeal_inventory_reservations'
        )
      ).rows.length;

    assert.deepEqual(await exact(' Blocked@Example.com '), {
      total: 1,
      entries: [email],
    });
    assert.equal(await reservations(), 1);
    assert.deepEqual(await exact('blocked+tag@example.com'), {
      total: 0,
      entries: [],
    });
    assert.deepEqual(await exact('ocked@example.com'), {
      total: 0,
      entries: [],
    });
    assert.equal(await reservations(), 1);
    assert.deepEqual(
      await providerStatus(db, ' Blocked@Example.com ', { suppressed: false }),
      { status: 'recorded', email }
    );
  } finally {
    await db.close();
  }
});

// The statement the Mail docs page gives operators for a stuck appeal.
const release = (id) => `
WITH released AS (
  UPDATE private.email_blacklist_appeals
  SET status = 'failed'
  WHERE id = '${id}'
    AND status IN ('dispatching', 'unknown')
    AND dispatched_at < clock_timestamp() - interval '72 hours'
  RETURNING id
)
INSERT INTO private.email_blacklist_appeal_events (appeal_id, outcome)
SELECT id, 'operator_released' FROM released;
`;

for (const stuck of ['dispatching', 'unknown']) {
  test(`a released ${stuck} dispatch keeps its feedback binding without reopening anything`, async () => {
    const db = await fixture();
    try {
      await seed(db);
      const appeal = await request(db);
      await bootstrap(db, appeal.id);
      await claim(db, appeal.id);
      if (stuck === 'unknown') await mark(db, appeal.id, 'unknown');
      await db.query(
        "UPDATE private.email_blacklist_appeals SET dispatched_at=clock_timestamp()-interval '400 days' WHERE id=$1",
        [appeal.id]
      );
      await db.exec(release(appeal.id));
      await db.query(
        'UPDATE private.email_appeal_transport_control SET binding=$1',
        [{ ...binding, configuration_set: 'rotated' }]
      );
      const bindings = await result(
        db,
        'SELECT public.email_appeal_feedback_bindings() result'
      );
      assert.ok(
        bindings.some(
          (value) => value.configuration_set === binding.configuration_set
        )
      );

      const refuses = async () => {
        assert.equal((await bootstrap(db, appeal.id)).status, 'invalid');
        assert.equal((await claim(db, appeal.id)).status, 'invalid');
        assert.equal((await confirm(db, appeal.id)).status, 'invalid');
        for (const outcome of ['sent', 'unknown'])
          await assert.rejects(
            mark(db, appeal.id, outcome),
            /email_appeal_delivery_state/
          );
        assert.equal(await authorizeDispatch(db, appeal.id), false);
        assert.equal((await row(db, appeal.id)).status, 'failed');
        assert.equal(await blocked(db), true);
      };
      await refuses();
    } finally {
      await db.close();
    }
  });
}

test('anon and authenticated cannot call the appeal suppression RPC', async () => {
  const db = await fixture();
  try {
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`SET ROLE ${role}`);
      await assert.rejects(
        result(db, 'SELECT public.email_appeal_block_statuses($1,$2) result', [
          ws,
          [email],
        ]),
        /permission denied for function email_appeal_block_statuses/
      );
      await db.exec('RESET ROLE');
    }
  } finally {
    await db.close();
  }
});

test('the flag helper stays private', async () => {
  const db = await fixture();
  try {
    for (const role of ['anon', 'authenticated', 'service_role'])
      assert.equal(
        await result(
          db,
          "SELECT has_function_privilege($1,'private.email_appeal_enabled(uuid)','EXECUTE') result",
          [role]
        ),
        false
      );
  } finally {
    await db.close();
  }
});

test('an unchanged recovery block ends the owned claim exactly once', async () => {
  const db = await fixture();
  try {
    const block = {
      account_id: binding.account_id,
      region: binding.region,
      suppressed: true,
      reason: 'BOUNCE',
      provider_generation: 'b'.repeat(64),
    };
    await seed(db);
    await providerStatus(db, email, block);
    const appeal = await request(db);
    assert.equal((await bootstrap(db, appeal.id)).status, 'verifying');
    const claimed = await row(db, appeal.id);
    const end = (tokenHash, generation = claimed.suppression.fingerprint) =>
      result(
        db,
        'SELECT public.email_appeal_reblock_claim($1,$2,$3,$4,$5) result',
        [appeal.id, claimed.recipient_id, tokenHash, generation, block]
      );

    assert.equal((await end(hash('another-owner'))).status, 'invalid');
    assert.equal(
      (await end(claimed.token_hash, 'another-generation')).status,
      'invalid'
    );
    assert.equal((await row(db, appeal.id)).status, 'verifying');

    assert.equal((await end(claimed.token_hash)).status, 'reblocked');
    const ended = await row(db, appeal.id);
    assert.equal(ended.status, 'reblocked');
    assert.ok(ended.cooldown_until >= claimed.cooldown_until);
    assert.equal((await end(claimed.token_hash)).status, 'reblocked');
    assert.deepEqual(await row(db, appeal.id), ended);
    const { rows } = await db.query(
      'SELECT outcome FROM private.email_blacklist_appeal_events WHERE appeal_id=$1 ORDER BY created_at',
      [appeal.id]
    );
    assert.deepEqual(
      rows.map((event) => event.outcome),
      ['requested', 'verifying', 'reblocked']
    );
  } finally {
    await db.close();
  }
});

test('the named dispatch keeps its binding outside the recent history', async () => {
  const db = await fixture();
  try {
    await seed(db);
    const appeal = await request(db);
    assert.equal((await bootstrap(db, appeal.id)).status, 'verifying');
    assert.equal((await claim(db, appeal.id)).status, 'dispatching');
    await db.query(
      'UPDATE private.email_appeal_transport_control SET binding=$1',
      [{ ...binding, configuration_set: 'rotated' }]
    );
    const sets = async (dispatchId) =>
      (
        await result(
          db,
          'SELECT public.email_appeal_feedback_bindings($1) result',
          [dispatchId]
        )
      ).map((item) => item.configuration_set);
    const { dispatch_id } = await row(db, appeal.id);

    assert.ok(!(await sets(null)).includes(binding.configuration_set));
    assert.ok(!(await sets(randomUUID())).includes(binding.configuration_set));
    assert.ok((await sets(dispatch_id)).includes(binding.configuration_set));
    // The named dispatch's binding is marked, so feedback records against it.
    const marked = (
      await result(
        db,
        'SELECT public.email_appeal_feedback_bindings($1) result',
        [dispatch_id]
      )
    ).filter((item) => item.named_dispatch);
    assert.deepEqual(marked, [{ ...binding, named_dispatch: true }]);
  } finally {
    await db.close();
  }
});
