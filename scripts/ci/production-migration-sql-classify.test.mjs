import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { checkVendored, parseSql, PINNED_SHA256 } from './pg-parser.mjs';
import {
  classifyMigrationSql,
  SqlScanError,
} from './production-migration-sql-classify.mjs';
import { splitLikeSupabase } from './supabase-sql-split.mjs';

const kinds = (sql) => classifyMigrationSql(sql).map((finding) => finding.kind);

test('the vendored parser matches its pinned digests and PostgreSQL 17', () => {
  for (const [name, digest] of Object.entries(PINNED_SHA256)) {
    const bytes = readFileSync(
      new URL(`vendor/libpg-query/${name}`, import.meta.url)
    );
    assert.equal(createHash('sha256').update(bytes).digest('hex'), digest);
  }
  assert.equal(Math.floor(parseSql('select 1').version / 10000), 17);
  assert.throws(
    () => checkVendored('libpg-query.wasm', Buffer.from('tampered')),
    /pinned SHA-256/
  );
  assert.throws(() => checkVendored('other.js', Buffer.from('')), /pinned/);
});

test('the CLI split port follows the Supabase CLI state machine', () => {
  const texts = (sql) => splitLikeSupabase(sql).map((piece) => piece.text);
  assert.deepEqual(texts('select 1;  select 2;;\n-- end'), [
    'select 1',
    'select 2',
    '-- end',
  ]);
  assert.deepEqual(texts("select 'a;b'; select $x$;$x$; select (1;2);"), [
    "select 'a;b'",
    'select $x$;$x$',
    'select (1;2)',
  ]);
  assert.deepEqual(
    texts(
      'create function f() returns int begin atomic select 1; end; select 2;'
    ),
    ['create function f() returns int begin atomic select 1; end', 'select 2']
  );
  // The CLI knows no backslash escapes in E'' strings.
  assert.deepEqual(texts("select E'\\'; drop table t; --';"), [
    "select E'\\'",
    'drop table t',
    "--'",
  ]);
  assert.equal(splitLikeSupabase('a;\n  b;')[1].offset, 5);
  // Outside quotes the CLI skips the character after a backslash.
  assert.deepEqual(texts('select 1 \\; select 2;'), ['select 1 \\; select 2']);
});

for (const sql of [
  "select E'\\'; drop table t; --';",
  "select E'a\\''; truncate t; select '';",
  'select 1 \\; drop table t;',
]) {
  test(`SQL the CLI splits apart from PostgreSQL refuses: ${JSON.stringify(sql)}`, () => {
    assert.throws(() => classifyMigrationSql(sql), SqlScanError);
  });
}

// PostgreSQL reads one statement with a comment; the CLI ends the E'' string
// early and sends `select 2` on its own. Each piece parses.
// The lexical check refuses this before the split comparison would.
test('pieces that differ from the statements PostgreSQL reads refuse', () => {
  assert.throws(
    () => classifyMigrationSql("select E'\\'' --'; select 2;\n;"),
    SqlScanError
  );
});

test('a file the CLI would send as one multi-statement query refuses', () => {
  assert.throws(
    () => classifyMigrationSql('select (1; drop table t; select 2);'),
    SqlScanError
  );
});

for (const [sql, expected] of [
  ['drop extension pg_cron;', ['drop-extension']],
  ['drop foreign table ft;', ['drop-table']],
  ['drop type t cascade;', ['drop-cascade (OBJECT_TYPE)']],
  ['drop function f() cascade;', ['drop-cascade (OBJECT_FUNCTION)']],
  ['delete from t;', ['delete-all']],
  [
    'with d as (delete from t returning 1) select count(*) from d;',
    ['delete-all'],
  ],
  ['prepare q as delete from t; execute q;', ['delete-all']],
  [
    'alter table t alter column e type vector(3) using null;',
    ['alter-column-type'],
  ],
  ['alter table t alter column e type int using e * 0;', ['alter-column-type']],
  [
    'alter table t alter column e type int using e::int;',
    ['alter-column-type'],
  ],
  ['alter table t alter column e type numeric(10, 0);', ['alter-column-type']],
  [
    "alter table t alter column p type text using case p when 'a' then 'b' end;",
    ['alter-column-type'],
  ],
  [
    'create function f() returns int language sql begin atomic truncate t; end;',
    ['truncate'],
  ],
  [
    'create function f() returns void language plpgsql as $$ begin exception when others then truncate t; end $$;',
    ['truncate'],
  ],
  ["do $$ begin execute 'drop table t'; end $$;", ['drop-table']],
  [
    "create function f() returns setof int language plpgsql as $$ begin return query execute 'delete from t returning 1'; end $$;",
    ['delete-all'],
  ],
  [
    "select cron.schedule(job_name => 'j', schedule => '0 3 * * *', command => 'drop schema s cascade');",
    ['drop-schema'],
  ],
]) {
  test(`destructive statements are read from the parse tree: ${JSON.stringify(sql)}`, () => {
    assert.deepEqual(kinds(sql), expected);
  });
}

for (const sql of [
  "copy t from program 'true';",
  'create rule r as on insert to t do instead nothing;',
  'alter system set fsync = off;',
  'alter role postgres set standard_conforming_strings = off;',
  'alter role r in database d set client_encoding = sjis;',
  'alter table t set tablespace other;',
  'drop sequence s;',
  'drop owned by r;',
  "set client_encoding = 'SJIS';",
  "set names 'SJIS';",
  "create function f() returns void language sql set standard_conforming_strings = off as 'select 1';",
  "insert into cron.job (schedule, command) values ('* * * * *', 'select 1');",
  "update cron.job set command = 'select 1';",
  "select dblink_exec('c', 'select 1');",
  "select query_to_xml('select 1', true, false, '');",
  "select cron.schedule('j', '* * * * *', format('select %s', 1));",
  "do $$ begin execute format('select %s', 1); end $$;",
  "do $$ declare q text := 'select 1'; begin execute q; end $$;",
  "do $$ declare c refcursor; begin open c for execute 'sel' || 'ect 1'; end $$;",
  'do language plv8 $$ x $$;',
  "create function f() returns int language c as 'lib', 'sym';",
  "do 'begin null; end' 'begin null; end';",
  "create function f() returns int language sql language sql as 'select 1';",
]) {
  test(`statements of unknown effect refuse: ${JSON.stringify(sql)}`, () => {
    const found = kinds(sql);
    assert.ok(
      found.some((kind) => kind.startsWith('unknown')),
      `${sql} -> ${JSON.stringify(found)}`
    );
  });
}

for (const sql of [
  'delete from t where id = 1;',
  'drop function f();',
  'drop type t;',
  'alter publication supabase_realtime drop table public.t;',
  'call p();',
  "select cron.schedule('j', '0 3 * * *', 'select public.cleanup()');",
  'select cron.alter_job(1, command => null);',
  "do $$ begin execute 'select 1'; end $$;",
  "do $$ declare c refcursor; begin open c for execute 'select 1'; end $$;",
  'create function f() returns void language plpgsql as $$ declare r public.t%rowtype; begin r.x := 1; perform 1; end $$;',
  'create function f() returns trigger language plpgsql as $$ begin new.x := 1; return new; end $$;',
  "select set_config('request.jwt.claims', '{}', true);",
  'select 1;\n\n-- trailing comment',
  '-- only a comment',
]) {
  test(`admitted forms read from the parse tree: ${JSON.stringify(sql)}`, () => {
    assert.deepEqual(classifyMigrationSql(sql), []);
  });
}

test('a DO body ending in part of the wrapper tag is read whole', () => {
  assert.deepEqual(kinds('do $x$ begin perform 1; end; --$guard$x$;'), []);
  assert.deepEqual(kinds('do $x$ begin truncate t; end; --$guard$x$;'), [
    'truncate',
  ]);
});

test('retyping a row variable cannot hide a statement', () => {
  const sql =
    'create function f() returns void language plpgsql as $$ declare r public.t%rowtype; begin r.x := 1; delete from t; end $$;';
  assert.deepEqual(kinds(sql), ['delete-all']);
});

for (const [sql, kind] of [
  [
    'create function f() returns void language plpgsql as $$ begin select 1 into; end $$;',
    'unreadable-body',
  ],
  [
    'create function f() returns void language plpgsql as $$ begin x.y := 1; end $$;',
    'unreadable-body',
  ],
  [
    "create function f() returns int language sql as 'select from where';",
    'unreadable-body',
  ],
]) {
  test(`bodies that do not parse refuse: ${JSON.stringify(sql)}`, () => {
    assert.ok(kinds(sql)[0].startsWith(kind));
  });
}

test('nested routine and EXECUTE bodies keep their source lines', () => {
  const sql = [
    'select 1;',
    'do $$',
    'begin',
    '  perform 1;',
    "  execute 'truncate t';",
    'end $$;',
    "create function f() returns int language sql as '",
    '  select 1;',
    "  delete from t';",
  ].join('\n');
  assert.deepEqual(classifyMigrationSql(sql), [
    { kind: 'truncate', line: 5 },
    { kind: 'delete-all', line: 9 },
  ]);
});

test('nesting deeper than the guard reads refuses', () => {
  let sql = 'truncate t';
  for (let depth = 0; depth < 10; depth += 1)
    sql = `do $q${depth}$ begin execute ${quote(sql)}; end $q${depth}$`;
  const found = kinds(`${sql};`);
  assert.ok(
    found.some((kind) => kind.startsWith('unknown (nesting)')),
    found.join()
  );
});

function quote(text) {
  return `'${text.replaceAll("'", "''")}'`;
}

const BOM = String.fromCodePoint(0xfeff);
for (const sql of ['select 1;\0drop table t;', `${BOM}select 1;`]) {
  test(`text the server reads differently refuses: ${JSON.stringify(sql)}`, () => {
    assert.throws(() => classifyMigrationSql(sql), SqlScanError);
  });
}

// Changes a person must look at: one that switches off triggers and foreign
// keys, and one that cannot be undone.
for (const [sql, kind] of [
  [
    'SET session_replication_role = replica;',
    'unknown (session_replication_role switches off triggers)',
  ],
  [
    "DO $$ BEGIN SET LOCAL session_replication_role = 'replica'; END $$;",
    'unknown (session_replication_role switches off triggers)',
  ],
  [
    "SELECT set_config('session_replication_role', 'replica', true);",
    'unknown (session_replication_role switches off triggers)',
  ],
  [
    'ALTER ROLE postgres SET session_replication_role = replica;',
    'unknown (session_replication_role switches off triggers)',
  ],
  [
    "SELECT pg_catalog.pg_drop_replication_slot('slot');",
    'unknown (pg_drop_replication_slot drops a replication slot)',
  ],
  [
    "DO $$ BEGIN PERFORM pg_drop_replication_slot('slot'); END $$;",
    'unknown (pg_drop_replication_slot drops a replication slot)',
  ],
])
  test(`a change a person must review refuses: ${sql}`, () => {
    assert.ok(
      classifyMigrationSql(sql).some((finding) => finding.kind === kind),
      JSON.stringify(classifyMigrationSql(sql))
    );
  });

for (const sql of [
  'SET session_replication_role = origin;',
  'RESET session_replication_role;',
  'SET session_replication_role TO DEFAULT;',
])
  test(`restoring session_replication_role admits: ${sql}`, () => {
    assert.deepEqual(
      classifyMigrationSql(sql).filter((finding) => !finding.notice),
      []
    );
  });

// Forms that main's guard refuses inside a DO block, refused wherever they run.
const inDo = (sql) => `DO $$ BEGIN ${sql} END $$;`;
const inExecute = (sql) =>
  `DO $$ BEGIN EXECUTE '${sql.replace(/;$/u, '').replaceAll("'", "''")}'; END $$;`;
for (const [sql, kind] of [
  ['DROP MATERIALIZED VIEW public.mv;', 'drop-materialized-view'],
  ['DROP MATERIALIZED VIEW IF EXISTS public.mv;', 'drop-materialized-view'],
  ['DROP PUBLICATION supabase_realtime;', 'drop-publication'],
  [
    'ALTER SEQUENCE public.s RESTART;',
    'sequence-restart (sequence or identity RESTART)',
  ],
  [
    'ALTER SEQUENCE public.s RESTART WITH 1;',
    'sequence-restart (sequence or identity RESTART)',
  ],
  [
    'ALTER TABLE public.t ALTER COLUMN id RESTART WITH 1;',
    'sequence-restart (sequence or identity RESTART)',
  ],
  [
    "SELECT pg_catalog.setval('public.s', 1, false);",
    'unknown (setval sets a sequence value)',
  ],
])
  for (const form of [sql, inDo(sql), inExecute(sql)])
    test(`a change main refuses in a DO block refuses: ${form}`, () => {
      assert.ok(
        classifyMigrationSql(form).some((finding) => finding.kind === kind),
        JSON.stringify(classifyMigrationSql(form))
      );
    });

for (const sql of [
  'ALTER PUBLICATION supabase_realtime DROP TABLE public.t;',
  'ALTER SEQUENCE public.s OWNED BY public.t.id;',
  'ALTER TABLE public.t ALTER COLUMN id SET INCREMENT BY 2;',
  'REFRESH MATERIALIZED VIEW public.mv;',
])
  test(`a sequence, publication or view change that keeps data admits: ${sql}`, () => {
    assert.deepEqual(
      classifyMigrationSql(inDo(sql)).filter((finding) => !finding.notice),
      []
    );
  });
