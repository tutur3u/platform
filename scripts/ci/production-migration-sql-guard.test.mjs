import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { earlierRoutines } from './production-migration-sql-callees.mjs';
import {
  REVIEWED_EXCEPTIONS,
  TRUSTED_ROUTINES,
} from './production-migration-sql-exceptions.mjs';
import {
  appliedMigration,
  classifyPending,
  decodeMigration,
  findDestructive,
  LIMITS,
  parseBatch,
  parseRaw,
  report,
  SqlScanError,
} from './production-migration-sql-guard.mjs';

const dir = 'apps/database/supabase/migrations';
const added = (name) => ({
  status: 'A',
  mode: '100644',
  path: `${dir}/${name}`,
});

// A migration is refused when the scan throws or reports a finding. When
// `kinds` is given and nothing is unreadable or of an unknown kind, the
// destructive findings must be exactly those.
function assertRefused(sql, kinds) {
  let findings;
  try {
    findings = findDestructive(sql);
  } catch (error) {
    if (error instanceof SqlScanError) return;
    throw error;
  }
  assert.notDeepEqual(findings, [], `${sql} must refuse`);
  const found = findings.map((finding) => finding.kind.split(' ')[0]);
  if (found.includes('unreadable-body') || found.includes('unknown')) return;
  if (kinds) assert.deepEqual(found, kinds);
}

test('additive migrations are admitted and listed in order', () => {
  const files = {
    [`${dir}/20261216000100_b.sql`]: 'create table public.b (id int);',
    [`${dir}/20261216000000_a.sql`]:
      'create or replace function f() returns void language sql as $$ update t set x = 1 $$;',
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
      [{ status, mode: '100644', path: `${dir}/20261101000000_old.sql` }],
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
    const result = classifyPending(
      [{ status: 'A', mode: '100644', path }],
      () => assert.fail('an unexpected file is never read')
    );
    assert.equal(result.refusals.length, 1);
    assert.match(result.refusals[0], /not a timestamped migration SQL file/);
  });
}

test('findings keep the line of the statement after a comment', () => {
  const sql = 'select 1;\n/* a\nb */\ntruncate t;';
  assert.deepEqual(findDestructive(sql), [{ kind: 'truncate', line: 4 }]);
});

test('line comments keep the following statement on its own line', () => {
  assert.deepEqual(findDestructive('-- note\nselect 1;\ndrop table t;'), [
    { kind: 'drop-table', line: 3 },
  ]);
});

test('raw diff parsing keeps status and mode and rejects malformed input', () => {
  const zero = '0'.repeat(40);
  const blob = 'a'.repeat(40);
  assert.deepEqual(
    parseRaw(
      `:000000 100644 ${zero} ${blob} A\0${dir}/x.sql\0:000000 120000 ${zero} ${blob} A\0${dir}/y.sql\0`
    ),
    [
      { status: 'A', mode: '100644', path: `${dir}/x.sql` },
      { status: 'A', mode: '120000', path: `${dir}/y.sql` },
    ]
  );
  assert.deepEqual(parseRaw(''), []);
  for (const raw of [
    `A\0${dir}/x.sql\0`,
    `:000000 100644 ${zero} ${blob} A\0`,
    `:000000 100644 ${zero} ${blob} AB\0${dir}/x.sql\0`,
  ])
    assert.throws(() => parseRaw(raw), /malformed-raw-diff/);
});

for (const mode of ['120000', '160000', '100755']) {
  test(`non-regular added file refuses: mode ${mode}`, () => {
    const result = classifyPending(
      [{ status: 'A', mode, path: `${dir}/20261216000000_link.sql` }],
      () => assert.fail('must not read a non-regular file')
    );
    assert.equal(result.refusals.length, 1);
    assert.match(result.refusals[0], new RegExp(`mode ${mode}`));
  });
}

for (const [sql, kind] of [
  [
    "update storage.buckets set allowed_mime_types = array['image/*'];\ndrop table public.users;",
    'drop-table',
  ],
  ["select '--'; drop table public.users;", 'drop-table'],
  ['/* outer /* inner */ still */ drop table public.users;', 'drop-table'],
  ['drop\ntable public.users;', 'drop-table'],
  ['drop /* note\n */ table public.users;', 'drop-table'],
  ['drop\nschema s cascade;', 'drop-schema'],
  ['alter table public.users\n  drop\n  column email;', 'drop-column'],
  ['alter table public.users drop email;', 'drop-column'],
  ['alter table public.users drop if exists email;', 'drop-column'],
  ['alter table t drop constraint c, drop column x;', 'drop-column'],
  ['do $$ begin drop table public.users; end $$;', 'drop-table'],
  ['do $$ begin truncate public.audit; end $$;', 'truncate'],
  ['do $$ begin if x then truncate t; end if; end $$;', 'truncate'],
  [
    'create function f() returns void language sql as $fn$ truncate t; $fn$;',
    'truncate',
  ],
]) {
  test(`scanner sees through layout, literals and bodies: ${JSON.stringify(sql)}`, () => {
    assertRefused(sql, [kind]);
  });
}

for (const sql of [
  'alter table t drop constraint c;',
  'alter table t alter column c drop default;',
  'alter table t alter column c drop not null;',
  'alter table t alter column c drop identity if exists;',
  "comment on table t is 'drop table t; truncate t';",
  'select "drop table" from t;',
  "select E'it''s drop table';",
]) {
  test(`data-preserving or quoted form is admitted: ${JSON.stringify(sql)}`, () => {
    assert.deepEqual(findDestructive(sql), []);
  });
}

for (const [sql, message] of [
  ["select 'open;", /unterminated quoted string/],
  ['select "open;', /unterminated quoted identifier/],
  ['/* open /* nested */ select 1;', /unterminated \/\* comment/],
]) {
  test(`unreadable SQL refuses: ${JSON.stringify(sql)}`, () => {
    const result = classifyPending([added('20261216000000_x.sql')], () => sql);
    assert.equal(result.refusals.length, 1);
    assert.match(result.refusals[0], message);
  });
}

for (const [sql, kinds] of [
  [
    "update t set msg = $$can't$$;\ndrop table public.users;\nupdate t set msg = $$won't$$;",
    ['drop-table'],
  ],
  ['select $$ -- $$; drop table public.users;', ['drop-table']],
  [
    'alter table public.users add column sep text default $$;$$, drop column email;',
    ['drop-column'],
  ],
  [
    "select 'a' like '%\\_%' escape'\\';\ndrop table public.users;\n-- '",
    ['drop-table'],
  ],
  [
    "select case when true then 'a' else'\\' end;\ndrop table public.users;\n-- '",
    ['drop-table'],
  ],
  ['-- note\rdrop table public.users;', ['drop-table']],
  ["do 'begin drop table public.users; end;';", ['drop-table']],
  ["do language plpgsql 'begin execute ''truncate t''; end';", ['truncate']],
  [
    "create function f() returns void language sql as 'truncate public.users;';",
    ['truncate'],
  ],
  [
    'create function f() returns void language sql begin atomic truncate public.users; end;',
    ['truncate'],
  ],
  ['do $$ begin <<l>> truncate t; end $$;', ['truncate']],
  ['alter table public.users drop"email";', ['drop-column']],
  ['alter table public.users drop identity;', ['drop-column']],
  ['alter table public.users drop expression;', ['drop-column']],
]) {
  test(`quoting and routine bodies cannot hide a statement: ${JSON.stringify(sql)}`, () => {
    assertRefused(sql, kinds);
  });
}

for (const sql of [
  'grant select, truncate on t to service_role;',
  'revoke grant option for truncate on t from anon;',
  'create trigger g after insert or truncate on t execute function f();',
  'prepare q as select $1; select a$b$c from t;',
  'alter table t alter column c drop default, add column n numeric(10, 2);',
  "create function f() returns text language sql as 'select ''drop''';",
]) {
  test(`benign privilege, trigger and parameter forms are admitted: ${JSON.stringify(sql)}`, () => {
    assert.deepEqual(findDestructive(sql), []);
  });
}

test('findings inside bodies keep source line numbers', () => {
  assert.deepEqual(
    findDestructive(
      'select 1;\r\ncreate function f() returns void language plpgsql as $$\nbegin\n  truncate t;\nend $$;'
    ),
    [{ kind: 'truncate', line: 4 }]
  );
});

test('an unterminated dollar quote refuses', () => {
  const result = classifyPending(
    [added('20261216000000_x.sql')],
    () => 'select 1; select $$ open;'
  );
  assert.match(result.refusals[0], /unterminated dollar-quoted string/);
});

for (const [sql, kinds] of [
  ["select E'a'\n'\\'--'; drop table public.users;", ['drop-table']],
  [
    "select E'a'\n'\\'/*';\ndrop table public.users;\nselect '*/'; -- '",
    ['drop-table'],
  ],
  [
    "do language 'plpgsql' 'begin drop table public.users; end;';",
    ['drop-table'],
  ],
  [
    "do language $$plpgsql$$ 'begin drop table public.users; end;';",
    ['drop-table'],
  ],
  ["do $$ begin execute ('drop table public.users'); end $$;", ['drop-table']],
  [
    "do $$ begin execute text 'drop table public.users'; end $$;",
    ['drop-table'],
  ],
  ['alter table only (public.users) drop column email;', ['drop-column']],
  [
    'alter foreign table if exists only (public.ft) drop column email;',
    ['drop-column'],
  ],
  ['alter table public.users drop constraint$1;', ['drop-column']],
  ['alter table public.users drop constrainté;', ['drop-column']],
]) {
  test(`continued strings, statement forms and names cannot hide a statement: ${JSON.stringify(sql)}`, () => {
    assertRefused(sql, kinds);
  });
}

for (const sql of [
  "do E'begin\\ndrop table public.users;\\nend;';",
  "do E'begin \\x64rop table public.users; end;';",
  "create function f() returns void language sql as E'drop\\ttable t;';",
  "do U&'begin drop table public.users; end;';",
  "do 'begin dr'\n'op table public.users; end;';",
  "create function f() returns void language sql as ''\n'truncate t;';",
  "set standard_conforming_strings = off;\nselect '\\'--'; drop table t;",
]) {
  test(`code text that differs from its source refuses: ${JSON.stringify(sql)}`, () => {
    assertRefused(sql);
  });
}

for (const sql of [
  'alter table only (public.t) alter column c drop default;',
  "comment on table t is\n  'first piece, '\n  'second piece''s end';",
  "create function f() returns text language sql as $$ select E'it''s' $$;",
  `grant select, /* ${'x'.repeat(70)} */ truncate on t to anon;`,
]) {
  test(`continued comments, Unicode data and long comments are admitted: ${JSON.stringify(sql)}`, () => {
    assert.deepEqual(findDestructive(sql), []);
  });
}

for (const [sql, kinds] of [
  ["select E'a' -- c\n'\\'--'; drop table public.users;", ['drop-table']],
  [
    "do $$ begin do 'begin drop table public.users; end'; end $$;",
    ['drop-table'],
  ],
  [
    "do $$ begin if true then do 'begin drop table t; end'; end if; end $$;",
    ['drop-table'],
  ],
  [
    "do $$ begin <<l>> do 'begin drop table public.users; end'; end $$;",
    ['drop-table'],
  ],
  [
    "create function f() returns void language plpgsql as $$ begin do 'begin truncate t; end'; end $$;",
    ['truncate'],
  ],
  [
    'do language $$plpgsql$$$$begin null; end; --$$; drop table public.users;',
    ['drop-table'],
  ],
  [
    "do language $$plpgsql$$E'begin perform \\'--\\'; end;'; drop table t;",
    ['drop-table'],
  ],
]) {
  test(`comments, nested DO and adjacent literals cannot hide a statement: ${JSON.stringify(sql)}`, () => {
    assertRefused(sql, kinds);
  });
}

for (const sql of [
  "do 'begin dr' -- c\n'op table public.users; end;';",
  'alter table public.U&"users" drop column email;',
  'set U&"standard_conforming_\\0073trings" = off;',
  "select set_config(E'standard_conforming_\\x73trings', 'off', false);",
  "select set_config('standard_conforming_'\n'strings', 'off', false);",
  "select set_config(name, 'off', false) from settings;",
  "update pg_settings set setting = 'off' where name = E'x';",
]) {
  test(`hidden quoting changes refuse: ${JSON.stringify(sql)}`, () => {
    assertRefused(sql);
  });
}

for (const sql of [
  "create trigger tr after insert on t for each row execute function notify('it''s ready');",
  "select set_config(\n  'audit.override_auth_uid', v_uid::text, true);",
]) {
  test(`trigger arguments and plain set_config are admitted: ${JSON.stringify(sql)}`, () => {
    assert.deepEqual(findDestructive(sql), []);
  });
}

for (const sql of [
  'do $$ begin perform 1; end $$;',
  "do 'begin perform 1; end';",
  'create function f() returns void language sql as $fn$ select 1 $fn$;',
  "create function f() returns text language sql as 'select $$x$$';",
  "select replace(v, U&'\\0130', 'i');",
  "select E'line\\nbreak';",
  "select E'a'\n'b';",
]) {
  // The regex lexer refused these forms because it could not read them; the
  // parse tree reads them, and they hold no destructive statement.
  test(`constructs the lexer could not read are classified: ${JSON.stringify(sql)}`, () => {
    const result = classifyPending([added('20261216000000_x.sql')], () => sql);
    assert.deepEqual(result.refusals, []);
  });
}

for (const [sql, kinds] of [
  [
    "select cron.schedule('cleanup', '0 3 * * *', 'truncate public.audit;');",
    ['truncate'],
  ],
  [
    "create function g() returns void language plpgsql as $$ declare v_sql text := 'drop table t'; begin execute v_sql; end $$;",
    ['drop-table'],
  ],
  [
    "create function g() returns void language plpgsql as $$ begin execute function('drop table t'); end $$;",
    ['drop-table'],
  ],
]) {
  test(`job commands and executed strings are read as SQL: ${JSON.stringify(sql)}`, () => {
    assertRefused(sql, kinds);
  });
}

for (const sql of [
  "select \"set_config\"('standard_conforming_strings', 'off', false);",
  'create aggregate sc(text, boolean) (sfunc = set_config, stype = text);',
]) {
  test(`indirect set_config refuses: ${JSON.stringify(sql)}`, () => {
    assertRefused(sql);
  });
}

// A comment between a function name and its arguments hid the call from the
// lexer; the parse tree sees a plain setting name.
test('a set_config call with a comment before its arguments is read', () => {
  assert.deepEqual(
    findDestructive("select set_config/* */('x', 'off', false);"),
    []
  );
});

test('migration bytes that are not UTF-8 refuse', () => {
  assert.throws(
    () => decodeMigration(Buffer.from([0x73, 0x65, 0xff, 0x3b])),
    SqlScanError
  );
  assert.equal(decodeMigration(Buffer.from('select 1;')), 'select 1;');
});

for (const sql of [
  "create trigger tr after insert on t referencing new table as new_rows for each statement execute function notify('it''s ready');",
  "select cron.schedule('job', '0 3 * * *', 'select public.cleanup()');",
]) {
  test(`trigger arguments and safe job commands are admitted: ${JSON.stringify(sql)}`, () => {
    assert.deepEqual(findDestructive(sql), []);
  });
}

test('the shared mailbox seed, a DO block that only inserts, is read and admitted', () => {
  const name = '20261217033100_seed_shared_mailboxes.sql';
  const read = (path) =>
    readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
  // The routines it calls are in earlier migrations.
  const earlier = earlierRoutines(() =>
    readdirSync(new URL(`../../${dir}`, import.meta.url))
      .filter((file) => file.endsWith('.sql') && file < name)
      .map((file) => `${dir}/${file}`)
      .map((path) => ({ path, source: read(path) }))
  );
  const { pending, refusals } = classifyPending([added(name)], read, earlier);
  assert.deepEqual(pending, [`${dir}/${name}`]);
  assert.deepEqual(refusals, []);
  const drop = (path) => `${read(path)}\nDROP TABLE public.mail_mailboxes;`;
  assert.match(
    classifyPending([added(name)], drop, earlier).refusals.join(),
    /: drop-table$/u
  );
});

test('the office_create_item migration, whose DO block only counts, is read and admitted', () => {
  const name = '20261217130000_office_create_item_restricted_parent.sql';
  const { pending, refusals, notices } = classifyPending(
    [added(name)],
    (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8')
  );
  assert.deepEqual(pending, [`${dir}/${name}`]);
  assert.deepEqual([...refusals, ...notices], []);
});

// The stated example must stay one the guard admits: an example it refuses
// would tell readers nothing about what a pass leaves out.
const example = LIMITS.filter((line) => line.startsWith('  '));
test('the example of the known limits is admitted, and the docs state it', () => {
  assert.deepEqual(findDestructive(example.join('\n')), []);
  for (const page of ['native-start-migration', 'start-migration-program']) {
    const text = readFileSync(
      new URL(`../../apps/docs/build/devops/${page}.mdx`, import.meta.url),
      'utf8'
    );
    assert.ok(text.includes(example.join('\n')), page);
    assert.match(text, /A pass is not proof that a migration is safe/u, page);
  }
});

// Each DELETE or UPDATE that reads a variable of its DO block is a notice of
// its own, with the line of the change and of the block.
const VARIABLE_CHANGES = [
  [
    'the example of the known limits',
    example.join('\n'),
    ['4: DELETE in the DO block on line 2 reads variable v'],
  ],
  [
    'several changes in several blocks',
    [
      'SELECT 1;',
      'DO $$ DECLARE v int := 5; w int := 6; BEGIN',
      '  UPDATE public.users SET x = w WHERE id = v;',
      '  DELETE FROM public.users WHERE id = v;',
      '  DELETE FROM public.users WHERE id = 7;',
      'END $$;',
      '-- another block',
      'DO $$ DECLARE r record; BEGIN',
      '  SELECT id INTO r FROM public.users LIMIT 1;',
      '  DELETE FROM public.users WHERE id = r.id;',
      'END $$;',
    ].join('\n'),
    [
      '3: UPDATE in the DO block on line 2 reads variables w, v',
      '4: DELETE in the DO block on line 2 reads variable v',
      '10: DELETE in the DO block on line 8 reads variable r.id',
    ],
  ],
  [
    'a variable named with the label of its block',
    'DO $$ <<b>> DECLARE v int := 5; BEGIN DELETE FROM public.users WHERE id = b.v; END $$;',
    ['1: DELETE in the DO block on line 1 reads variable b.v'],
  ],
  [
    'values passed to a constant EXECUTE',
    [
      'DO $$ DECLARE v int := 5; w int := 6; BEGIN',
      "  EXECUTE 'DELETE FROM public.users WHERE id = $2' USING w, v;",
      '  PERFORM w;',
      'END $$;',
    ].join('\n'),
    ['2: DELETE in the DO block on line 1 reads variable v'],
  ],
  [
    'a nested block',
    [
      'DO $a$ BEGIN',
      '  DO $b$ DECLARE v int := 5; BEGIN',
      '    DELETE FROM public.users WHERE id = v;',
      '  END $b$;',
      'END $a$;',
    ].join('\n'),
    ['3: DELETE in the DO block on line 2 reads variable v'],
  ],
  [
    'changes that read no variable',
    [
      'DO $$ DECLARE v int := 5; BEGIN',
      '  PERFORM v;',
      '  UPDATE public.users SET v = 1 WHERE id = 5;',
      "  EXECUTE 'DELETE FROM public.users WHERE v = 5';",
      'END $$;',
      'DELETE FROM public.users WHERE v = 5;',
    ].join('\n'),
    [],
  ],
  [
    'a routine that is only stored',
    'CREATE FUNCTION public.f(v int) RETURNS void LANGUAGE plpgsql AS $$ BEGIN DELETE FROM public.users WHERE id = v; END $$;',
    [],
  ],
];
for (const [name, sql, expected] of VARIABLE_CHANGES)
  test(`changes that read a variable in a DO block are notices: ${name}`, () => {
    const file = `${dir}/20261216000000_x.sql`;
    const { refusals, notices } = classifyPending(
      [added('20261216000000_x.sql')],
      () => sql
    );
    assert.deepEqual(
      notices,
      expected.map((text) => `${file}:${text}`)
    );
    // They never add to, or take from, what refuses.
    assert.deepEqual(
      refusals,
      findDestructive(sql).map(({ kind, line }) => `${file}:${line}: ${kind}`)
    );
  });

test('a refused loop is still refused, and its variable is named', () => {
  const sql =
    'DO $$ DECLARE r record; BEGIN FOR r IN SELECT id FROM public.users LOOP DELETE FROM public.users WHERE id = r.id; END LOOP; END $$;';
  const { refusals, notices } = classifyPending(
    [added('20261216000000_x.sql')],
    () => sql
  );
  assert.match(refusals.join(), /:1: loop-delete/u);
  assert.match(
    notices.join(),
    /:1: DELETE in the DO block on line 1 reads variable r\.id$/u
  );
});

const result = {
  pending: ['a.sql'],
  refusals: [],
  notices: [],
  reviewable: [],
};
test('a pass prints the known limits, in the log and the summary', () => {
  const { log, summary } = report('a..b', result);
  assert.deepEqual(log, [
    'Pending production migration SQL a..b: 1',
    '- a.sql',
    ...LIMITS,
  ]);
  for (const line of LIMITS) assert.ok(summary.includes(line), line);
});

test('a refusal or an empty range prints no limits', () => {
  const refused = report('a..b', { ...result, refusals: ['a.sql:1: x%y'] });
  assert.ok(refused.log.includes('::error::a.sql:1: x%25y'));
  assert.match(refused.log.at(-1), /^::error::Automatic production/u);
  const hashed = report('a..b', {
    ...result,
    refusals: ['a.sql:1: x'],
    reviewable: [{ path: 'a.sql', sha256: '00', refusals: ['a.sql:1: x'] }],
  });
  assert.match(hashed.log.at(-2), /REVIEWED_EXCEPTIONS/u);
  assert.equal(
    hashed.log.at(-1),
    '{"path":"a.sql","sha256":"00","refusals":["a.sql:1: x"]}'
  );
  const empty = report('a..b', { ...result, pending: [] });
  for (const { log, summary } of [refused, empty])
    assert.ok(!`${log}${summary}`.includes(LIMITS[0]));
});

test('a notice is printed and does not refuse', () => {
  const { log, summary } = report('a..b', {
    ...result,
    notices: ['a.sql:1: n'],
  });
  assert.ok(log.includes('::notice::a.sql:1: n'));
  assert.ok(summary.includes('- Note: a.sql:1: n'));
  assert.ok(log.includes(LIMITS[0]));
});

test('applied migrations are read whatever their name', () => {
  for (const name of [
    '20230428053924_add_supa_audit_v0.3.1.sql',
    '20230923142854_recreate-user-handle-field.sql',
  ])
    assert.ok(appliedMigration(`${dir}/${name}`), name);
  assert.ok(!appliedMigration(`${dir}/README.md`));
  assert.ok(!appliedMigration(''));
});

test('batched blobs are split by their byte sizes', () => {
  const id = 'a'.repeat(40);
  const bytes = Buffer.from(`${id} blob 5\né\n\nx\n${id} blob 0\n\n`, 'utf8');
  assert.deepEqual(parseBatch(bytes, ['a', 'b']), [
    { path: 'a', source: 'é\n\nx' },
    { path: 'b', source: '' },
  ]);
  assert.throws(
    () => parseBatch(Buffer.from('main:c missing\n'), ['c']),
    /malformed-cat-file-batch/u
  );
});
