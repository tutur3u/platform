import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  fixture,
  flagEnabled,
  otherWs,
  result,
  rollback,
  setFlag,
  ws,
} from './email-blacklist-appeals-fixture.mjs';

const early = '2026-01-01T00:00:00Z';
const late = '2026-01-02T00:00:00Z';

const flagRows = async (db, workspace = ws) =>
  (
    await db.query(
      "SELECT id,value FROM public.workspace_secrets WHERE ws_id=$1 AND name='email_blacklist_appeals' ORDER BY created_at,id",
      [workspace]
    )
  ).rows;
const writeFlagRow = async (db, value, workspace = ws) =>
  db.query(
    'UPDATE public.workspace_secrets s SET value=$2 FROM private.email_appeal_flag_rows f WHERE f.secret_id=s.id AND f.ws_id=$1',
    [workspace, value]
  );
// public.put_workspace_secret_config updates the oldest row under the name.
const writeOldestRow = async (db, value, workspace = ws) =>
  db.query(
    "UPDATE public.workspace_secrets SET value=$2 WHERE id=(SELECT id FROM public.workspace_secrets WHERE ws_id=$1 AND name='email_blacklist_appeals' ORDER BY created_at,id LIMIT 1)",
    [workspace, value]
  );

test('new flag writes must store true or false', async () => {
  const db = await fixture();
  try {
    await setFlag(db);
    for (const value of ['yes', 'TRUE', ' true', '1', '', null])
      await assert.rejects(
        db.query(
          "INSERT INTO public.workspace_secrets(ws_id,name,value) VALUES ($1,'email_blacklist_appeals',$2)",
          [ws, value]
        ),
        /email_appeal_flag_boolean/,
        `insert ${JSON.stringify(value)}`
      );
    assert.deepEqual(await flagRows(db), []);

    await setFlag(db, { value: 'true' });
    for (const value of ['on', 'False', null])
      await assert.rejects(
        writeFlagRow(db, value),
        /email_appeal_flag_boolean/,
        `update ${JSON.stringify(value)}`
      );
    assert.equal(await flagEnabled(db), true);
    await writeFlagRow(db, 'false');
    assert.equal(await flagEnabled(db), false);
  } finally {
    await db.close();
  }
});

test('a workspace holds one flag row', async () => {
  const db = await fixture();
  try {
    await assert.rejects(
      db.query(
        "INSERT INTO public.workspace_secrets(ws_id,name,value) VALUES ($1,'email_blacklist_appeals','false')",
        [ws]
      ),
      /email_appeal_flag_exists/
    );
    assert.equal(await flagEnabled(db), true);
    await setFlag(db, { value: 'true', workspace: otherWs });
    assert.equal(await flagEnabled(db, otherWs), true);
  } finally {
    await db.close();
  }
});

test('an earlier row under the name is never the flag and cannot become it', async () => {
  const db = await fixture();
  try {
    await setFlag(db, { legacy: [{ value: 'true' }, { value: 'opaque' }] });
    assert.equal(await flagEnabled(db), false);
    const [first] = await flagRows(db);
    await assert.rejects(
      db.query('UPDATE public.workspace_secrets SET value=$2 WHERE id=$1', [
        first.id,
        'false',
      ]),
      /email_appeal_flag_legacy_row/
    );
    await db.query(
      "INSERT INTO public.workspace_secrets(ws_id,name,value) VALUES ($1,'OTHER_SETTING','true')",
      [ws]
    );
    await assert.rejects(
      db.query(
        "UPDATE public.workspace_secrets SET name='email_blacklist_appeals' WHERE ws_id=$1 AND name='OTHER_SETTING'",
        [ws]
      ),
      /email_appeal_flag_rename/
    );
    // An earlier row can still be moved out of the way or removed.
    await db.query(
      "UPDATE public.workspace_secrets SET name='LEGACY_APPEALS' WHERE id=$1",
      [first.id]
    );

    await setFlag(db, { value: 'true', legacy: [{ value: 'false' }] });
    assert.equal(await flagEnabled(db), true);
    await assert.rejects(
      db.query(
        "UPDATE public.workspace_secrets s SET name='MOVED' FROM private.email_appeal_flag_rows f WHERE f.secret_id=s.id"
      ),
      /email_appeal_flag_row_fixed/
    );
  } finally {
    await db.close();
  }
});

for (const [from, to] of [
  ['true', 'false'],
  ['false', 'true'],
])
  test(`a ${to} write lands on the row that is read, or fails: ${from} rows`, async () => {
    const db = await fixture();
    try {
      // One flag row: the oldest-row writer and the reader use the same row.
      await setFlag(db, { value: from });
      await writeOldestRow(db, to);
      assert.equal(await flagEnabled(db), to === 'true');

      // An earlier row under the name and a flag row, both holding `from`.
      await setFlag(db, {
        value: from,
        legacy: [{ value: from, createdAt: early }],
      });
      await assert.rejects(
        writeOldestRow(db, to),
        /email_appeal_flag_legacy_row/
      );
      assert.equal(await flagEnabled(db), from === 'true');
      await writeFlagRow(db, to);
      assert.equal(await flagEnabled(db), to === 'true');
      assert.deepEqual(
        (await flagRows(db)).map((entry) => entry.value),
        [from, to]
      );
    } finally {
      await db.close();
    }
  });

test('the rollback removes the flag rows it recorded and keeps every earlier row', async () => {
  const db = await fixture();
  try {
    // An encrypted credential keeps no plaintext value.
    await setFlag(db, {
      value: 'true',
      legacy: [{ value: null, createdAt: early }],
    });
    await setFlag(db, {
      workspace: otherWs,
      legacy: [{ value: 'plaintext-credential', createdAt: late }],
    });
    await db.exec(rollback);
    assert.deepEqual(
      (await flagRows(db)).map((entry) => entry.value),
      [null]
    );
    assert.deepEqual(
      (await flagRows(db, otherWs)).map((entry) => entry.value),
      ['plaintext-credential']
    );
    assert.equal(
      await result(
        db,
        "SELECT to_regclass('private.email_appeal_flag_rows') IS NULL AND NOT EXISTS (SELECT 1 FROM private.workspace_secret_name_tiers WHERE match='email_blacklist_appeals') result"
      ),
      true
    );
  } finally {
    await db.close();
  }
});

test('Data API roles neither read nor write the flag row', async () => {
  const db = await fixture();
  try {
    // The root secret-manager policy on public.workspace_secrets admits the
    // caller to every workspace's rows; the flag stays out of reach anyway.
    await db.exec(`
      GRANT SELECT,INSERT,UPDATE,DELETE ON public.workspace_secrets TO anon,authenticated;
      ALTER TABLE public.workspace_secrets ENABLE ROW LEVEL SECURITY;
      CREATE POLICY root_secret_manager ON public.workspace_secrets FOR ALL TO authenticated USING (true) WITH CHECK (true);
      INSERT INTO public.workspace_secrets(ws_id,name,value) VALUES ('${ws}','OTHER_SETTING','visible');
    `);
    await db.exec('SET ROLE authenticated');
    try {
      const { rows } = await db.query(
        'SELECT name,value FROM public.workspace_secrets'
      );
      assert.deepEqual(rows, [{ name: 'OTHER_SETTING', value: 'visible' }]);
      await assert.rejects(
        db.query(
          "INSERT INTO public.workspace_secrets(ws_id,name,value) VALUES ($1,'email_blacklist_appeals','true')",
          [otherWs]
        ),
        /row-level security/
      );
      await assert.rejects(
        db.query(
          "UPDATE public.workspace_secrets SET name='email_blacklist_appeals' WHERE name='OTHER_SETTING'"
        ),
        /row-level security|email_appeal_flag_rename/
      );
      const updated = await db.query(
        "UPDATE public.workspace_secrets SET value='false' WHERE name='email_blacklist_appeals'"
      );
      assert.equal(updated.affectedRows, 0);
    } finally {
      await db.exec('RESET ROLE');
    }
    assert.equal(await flagEnabled(db), true);
  } finally {
    await db.close();
  }
});
