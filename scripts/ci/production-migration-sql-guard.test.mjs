import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyPending,
  findDestructive,
  parseNameStatus,
  stripSqlComments,
} from './production-migration-sql-guard.mjs';

const dir = 'apps/database/supabase/migrations';
const added = (name) => ({ status: 'A', path: `${dir}/${name}` });

test('additive migrations are admitted and listed in order', () => {
  const files = {
    [`${dir}/20261216000100_b.sql`]: 'create table public.b (id int);',
    [`${dir}/20261216000000_a.sql`]:
      'create or replace function f() returns void language sql as $$ update t set x = 1; delete from t where false $$;',
  };
  const result = classifyPending(
    [added('20261216000100_b.sql'), added('20261216000000_a.sql')],
    (path) => files[path]
  );
  assert.deepEqual(result.refusals, []);
  assert.deepEqual(result.pending, [
    `${dir}/20261216000000_a.sql`,
    `${dir}/20261216000100_b.sql`,
  ]);
});

for (const [sql, kind] of [
  ['drop table public.users;', 'drop-table'],
  ['  DROP TABLE IF EXISTS x;', 'drop-table'],
  ['select 1; drop schema s cascade;', 'drop-schema'],
  ['truncate public.audit;', 'truncate'],
  ['select 1; truncate public.audit;', 'truncate'],
  ['alter table public.t drop column secret;', 'drop-column'],
  ['alter table t\n  drop column if exists c;', 'drop-column'],
]) {
  test(`destructive statement refuses: ${kind} in ${JSON.stringify(sql)}`, () => {
    const result = classifyPending([added('20261216000000_x.sql')], () => sql);
    assert.equal(result.refusals.length, 1);
    assert.match(result.refusals[0], new RegExp(`: ${kind}$`));
  });
}

for (const sql of [
  'revoke truncate, delete on t from anon;',
  'create trigger no_truncate before truncate on t execute function f();',
  "comment on table t is 'no role may truncate it';",
  '-- drop table t;\nselect 1;',
  '/* drop table t;\n truncate t; */ select 1;',
  'drop function if exists f();',
  'drop policy p on t;',
]) {
  test(`non-destructive form is admitted: ${JSON.stringify(sql)}`, () => {
    assert.deepEqual(findDestructive(sql), []);
  });
}

for (const status of ['M', 'D', 'T']) {
  test(`changed applied migration refuses with status ${status}`, () => {
    const result = classifyPending(
      [{ status, path: `${dir}/20261101000000_old.sql` }],
      () => assert.fail('must not read a non-added file')
    );
    assert.equal(result.refusals.length, 1);
    assert.match(result.refusals[0], new RegExp(`status ${status}`));
  });
}

for (const path of [
  `${dir}/notes.md`,
  `${dir}/2026121600000_short.sql`,
  `${dir}/nested/20261216000000_x.sql`,
  `${dir}/20261216000000_Upper.sql`,
]) {
  test(`unexpected file refuses: ${path}`, () => {
    const result = classifyPending([{ status: 'A', path }], () => '');
    assert.equal(result.refusals.length, 1);
    assert.match(result.refusals[0], /not a timestamped migration SQL file/);
  });
}

test('comment stripping keeps line numbers', () => {
  const sql = 'select 1;\n/* a\nb */\ntruncate t;';
  assert.equal(stripSqlComments(sql).split('\n').length, 4);
  assert.deepEqual(findDestructive(sql), [{ kind: 'truncate', line: 4 }]);
});

test('line comments keep the following statement on its own line', () => {
  assert.deepEqual(findDestructive('-- note\nselect 1;\ndrop table t;'), [
    { kind: 'drop-table', line: 3 },
  ]);
});

test('name-status parsing rejects malformed input', () => {
  assert.deepEqual(parseNameStatus(`A\0${dir}/x.sql\0`), [
    { status: 'A', path: `${dir}/x.sql` },
  ]);
  assert.deepEqual(parseNameStatus(''), []);
  assert.throws(() => parseNameStatus('A\0'), /malformed-name-status/);
});
