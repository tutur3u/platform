import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  binding,
  bootstrap,
  email,
  fixture,
  hash,
  providerStatus,
  request,
  result,
  row,
  seed,
} from './email-blacklist-appeals-fixture.mjs';

const block = (generation) => ({
  account_id: binding.account_id,
  region: binding.region,
  suppressed: true,
  reason: 'BOUNCE',
  provider_generation: generation.repeat(64),
});
const reblockClaim = (db, claimed, status, tokenHash = claimed.token_hash) =>
  result(
    db,
    'SELECT public.email_appeal_reblock_claim($1,$2,$3,$4,$5) result',
    [
      claimed.id,
      claimed.recipient_id,
      tokenHash,
      claimed.suppression.fingerprint,
      status,
    ]
  );

// The same observation ends the claim directly; a changed one ends it through
// email_appeal_record_provider_status. Neither may shorten a longer cooldown.
for (const [path, recorded, observed] of [
  ['an unchanged observation', 'b', 'b'],
  ['a changed observation', 'b', 'c'],
])
  test(`a recovery reblock keeps a longer cooldown: ${path}`, async () => {
    const db = await fixture();
    try {
      await seed(db);
      await providerStatus(db, email, block(recorded));
      const appeal = await request(db);
      assert.equal((await bootstrap(db, appeal.id)).status, 'verifying');
      await db.query(
        "UPDATE private.email_blacklist_appeals SET cooldown_until=clock_timestamp()+interval '365 days' WHERE id=$1",
        [appeal.id]
      );
      const claimed = await row(db, appeal.id);

      assert.equal(
        (await reblockClaim(db, claimed, block(observed))).status,
        'reblocked'
      );

      const ended = await row(db, appeal.id);
      assert.equal(ended.status, 'reblocked');
      assert.equal(
        ended.cooldown_until.getTime(),
        claimed.cooldown_until.getTime()
      );
    } finally {
      await db.close();
    }
  });

test('an older appeal with the longer cooldown still holds the address', async () => {
  const db = await fixture();
  try {
    await seed(db);
    const older = await request(db, email, 'older');
    const newer = await request(db, email, 'newer').catch(() => null);
    assert.equal(newer, null, 'the open appeal holds the address');
    // The older appeal was reblocked with an escalated cooldown; a newer
    // attempt then failed and its own 48-hour cooldown has run out.
    await db.query(
      "UPDATE private.email_blacklist_appeals SET status='reblocked',created_at=clock_timestamp()-interval '3 days',cooldown_until=clock_timestamp()+interval '6 days' WHERE id=$1",
      [older.id]
    );
    await db.query(
      `INSERT INTO private.email_blacklist_appeals(ws_id,email,email_hash,reason,suppression,token_hash,status,created_at,cooldown_until)
       SELECT ws_id,email,email_hash,reason,suppression,$2,'failed',clock_timestamp()-interval '2 days',clock_timestamp()-interval '1 second'
       FROM private.email_blacklist_appeals WHERE id=$1`,
      [older.id, hash('newer-failed')]
    );

    await assert.rejects(request(db, email, 'third'), /email_appeal_cooldown/);

    await db.query(
      "UPDATE private.email_blacklist_appeals SET cooldown_until=clock_timestamp()-interval '1 second' WHERE id=$1",
      [older.id]
    );
    assert.equal(
      (await request(db, email, 'third')).status,
      'waiting_recipient'
    );
  } finally {
    await db.close();
  }
});

test('a fenced delivery mark ends only the claim that holds the token', async () => {
  const db = await fixture();
  try {
    await seed(db);
    const appeal = await request(db);
    assert.equal((await bootstrap(db, appeal.id)).status, 'verifying');
    const claimed = await row(db, appeal.id);
    const mark = (tokenHash) =>
      result(
        db,
        'SELECT public.email_appeal_mark_delivery($1,$2,$3,$4) result',
        [appeal.id, 'failed', null, tokenHash]
      );

    await assert.rejects(
      mark(hash('another-claim')),
      /email_appeal_delivery_state/
    );
    assert.equal((await row(db, appeal.id)).status, 'verifying');
    assert.equal((await mark(claimed.token_hash)).status, 'failed');
  } finally {
    await db.close();
  }
});
