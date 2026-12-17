import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  classifyPending,
  decodeMigration,
  findDestructive,
  MIGRATIONS_DIR,
  parseRaw,
  REVIEWED_EXCEPTIONS,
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
      'create or replace function f() returns void language sql as $$ update t set x = 1; delete from public.t where false $$;',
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

const seedName = '20261217033100_seed_shared_mailboxes.sql';
const seedPath = `${MIGRATIONS_DIR}/${seedName}`;
const seedBytes = readFileSync(new URL(`../../${seedPath}`, import.meta.url));
const classifyOne = (name, content) =>
  classifyPending([added(name)], (path) => {
    assert.equal(path, `${dir}/${name}`);
    return content;
  });

const officeName = '20261217130000_office_create_item_restricted_parent.sql';
const officePath = `${MIGRATIONS_DIR}/${officeName}`;
const officeBytes = readFileSync(
  new URL(`../../${officePath}`, import.meta.url)
);

test('the reviewed exceptions list exactly two pinned migrations', () => {
  assert.deepEqual(REVIEWED_EXCEPTIONS, [
    {
      path: seedPath,
      sha256:
        '83cda705fccb98abd2d51128d800ff5d1bca015214f4ba61f07fcac7a6e3ebab',
    },
    {
      path: officePath,
      sha256:
        '49863e1dfce0e5125adb490e9276636d5811c8c989e9a40281a64618773543d5',
    },
  ]);
  assert.ok(Object.isFrozen(REVIEWED_EXCEPTIONS));
  for (const entry of REVIEWED_EXCEPTIONS) assert.ok(Object.isFrozen(entry));
  // The office pin is the committed blob: 5590 bytes, git blob a8cf81aa95ad.
  assert.equal(officeBytes.length, 5590);
  assert.equal(
    createHash('sha1')
      .update(`blob ${officeBytes.length}\0`)
      .update(officeBytes)
      .digest('hex'),
    'a8cf81aa95ad19782553cf1087e85d2f30c765b1'
  );
  // The pin is the committed blob: 13118 bytes, git blob cdabce9be4e6.
  assert.equal(seedBytes.length, 13118);
  assert.equal(
    createHash('sha1')
      .update(`blob ${seedBytes.length}\0`)
      .update(seedBytes)
      .digest('hex'),
    'cdabce9be4e604b7a9e54aea6a3a7d5961ced628'
  );
});

test('the scanner alone refuses the excepted migration', () => {
  assert.throws(
    () => findDestructive(seedBytes.toString('utf8')),
    /DO block is not supported/u
  );
});

test('the exact reviewed path and bytes are admitted without a scan', () => {
  for (const content of [seedBytes, seedBytes.toString('utf8')]) {
    const result = classifyOne(seedName, content);
    assert.deepEqual(result.refusals, []);
    assert.deepEqual(result.pending, [seedPath]);
    assert.deepEqual(result.reviewed, [seedPath]);
  }
  // Other pending files are still scanned alongside it.
  const result = classifyPending(
    [added(seedName), added('20261217040000_drop.sql')],
    (path) => (path === seedPath ? seedBytes : 'drop table public.t;')
  );
  assert.deepEqual(result.reviewed, [seedPath]);
  assert.deepEqual(result.refusals, [
    `${dir}/20261217040000_drop.sql:1: drop-table`,
  ]);
});

test('any byte change to the reviewed migration refuses', () => {
  // Each change keeps the SQL's meaning, so only the exception differs.
  const flip = (index) => {
    const changed = Buffer.from(seedBytes);
    changed[index] ^= 0x01;
    return changed;
  };
  const variants = [
    flip(10), // a letter in the first comment
    flip(seedBytes.indexOf("'Marketing'") + 1), // M becomes L in a literal
    flip(seedBytes.length - 1), // the final newline becomes a vertical tab
    seedBytes.subarray(0, -1),
    Buffer.concat([seedBytes, Buffer.from('\n')]),
    Buffer.from(seedBytes.toString('utf8').replaceAll('\n', '\r\n')),
    Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), seedBytes]),
  ];
  for (const [i, content] of variants.entries()) {
    assert.notDeepEqual(content, seedBytes, `variant ${i}`);
    const result = classifyOne(seedName, content);
    assert.deepEqual(result.reviewed, [], `variant ${i}`);
    assert.deepEqual(
      result.refusals,
      [`${seedPath}: DO block is not supported`],
      `variant ${i}`
    );
  }
});

test('the reviewed bytes at any other path are scanned and refused', () => {
  for (const name of [
    '20261217033101_seed_shared_mailboxes.sql',
    '20261217033100_seed_shared_mailboxes_v2.sql',
    '20261217033100_seed_shared_mailbox.sql',
    '30261217033100_seed_shared_mailboxes.sql',
  ]) {
    const result = classifyOne(name, seedBytes);
    assert.deepEqual(result.reviewed, [], name);
    assert.deepEqual(
      result.refusals,
      [`${dir}/${name}: DO block is not supported`],
      name
    );
  }
  // Paths that only resemble it are refused before they are read, so they
  // never reach the exception.
  for (const path of [
    `./${seedPath}`,
    `${seedPath.toUpperCase()}`,
    `apps/database/supabase/migrations/../migrations/${seedName}`,
    `other/${seedPath}`,
    seedName,
  ]) {
    const result = classifyPending(
      [{ status: 'A', mode: '100644', path }],
      () => assert.fail(`${path} is never read`)
    );
    assert.deepEqual(result.reviewed, [], path);
    assert.deepEqual(result.pending, [], path);
    assert.deepEqual(
      result.refusals,
      [`${path}: not a timestamped migration SQL file`],
      path
    );
  }
});

test('the reviewed path with other content is scanned and refused', () => {
  for (const [sql, refusal] of [
    ['do $$ begin perform 1; end $$;', 'DO block is not supported'],
    ['drop table public.mail_mailboxes;', '1: drop-table'],
    ['', null],
  ]) {
    const result = classifyOne(seedName, sql);
    assert.deepEqual(result.reviewed, []);
    assert.deepEqual(
      result.refusals,
      refusal === null
        ? []
        : [`${seedPath}${refusal.startsWith('1:') ? ':' : ': '}${refusal}`]
    );
  }
});

test('another migration with a DO block still refuses', () => {
  const result = classifyOne(
    '20261217050000_other.sql',
    'do $$ begin insert into public.t values (1); end $$;'
  );
  assert.deepEqual(result.reviewed, []);
  assert.deepEqual(result.refusals, [
    `${dir}/20261217050000_other.sql: DO block is not supported`,
  ]);
});

test('a reviewed migration that is edited, renamed or not a regular file refuses', () => {
  for (const [status, mode] of [
    ['M', '100644'],
    ['D', '000000'],
    ['A', '100755'],
    ['A', '120000'],
  ]) {
    const result = classifyPending(
      [{ status, mode, path: seedPath }],
      () => seedBytes
    );
    assert.deepEqual(result.reviewed, [], `${status} ${mode}`);
    assert.deepEqual(result.pending, [], `${status} ${mode}`);
    assert.equal(result.refusals.length, 1, `${status} ${mode}`);
  }
});

test('the office migration is refused by the scanner only for its DO block', () => {
  const sql = officeBytes.toString('utf8');
  assert.throws(() => findDestructive(sql), /DO block is not supported/u);
  const start = sql.indexOf('\ndo $$\n');
  const end = sql.indexOf('end;\n$$;\n', start);
  assert.ok(start > 0 && end > start);
  const withoutDo =
    sql.slice(0, start + 1) + sql.slice(end + 'end;\n$$;\n'.length);
  assert.deepEqual(findDestructive(withoutDo), []);
});

test('each reviewed path admits only its own exact bytes', () => {
  const office = classifyOne(officeName, officeBytes);
  assert.deepEqual(office.refusals, []);
  assert.deepEqual(office.reviewed, [officePath]);
  // Both reviewed files together are admitted; an unlisted DO block beside
  // them is still scanned and refused.
  const both = classifyPending(
    [added(seedName), added(officeName), added('20261217140000_other.sql')],
    (path) =>
      path === seedPath
        ? seedBytes
        : path === officePath
          ? officeBytes
          : 'do $$ begin perform 1; end $$;'
  );
  assert.deepEqual(both.reviewed, [seedPath, officePath]);
  assert.deepEqual(both.refusals, [
    `${dir}/20261217140000_other.sql: DO block is not supported`,
  ]);
  // Swapped bytes match neither entry.
  for (const [name, path, content] of [
    [officeName, officePath, seedBytes],
    [seedName, seedPath, officeBytes],
  ]) {
    const result = classifyOne(name, content);
    assert.deepEqual(result.reviewed, [], name);
    assert.deepEqual(result.refusals, [`${path}: DO block is not supported`]);
  }
});

test('any byte change to the office migration or another path refuses', () => {
  const flip = (index) => {
    const changed = Buffer.from(officeBytes);
    changed[index] ^= 0x01;
    return changed;
  };
  for (const [i, content] of [
    flip(10),
    flip(officeBytes.indexOf('v_count') + 1),
    flip(officeBytes.length - 1),
    officeBytes.subarray(0, -1),
    Buffer.concat([officeBytes, Buffer.from('\n')]),
  ].entries()) {
    const result = classifyOne(officeName, content);
    assert.deepEqual(result.reviewed, [], `variant ${i}`);
    assert.deepEqual(
      result.refusals,
      [`${officePath}: DO block is not supported`],
      `variant ${i}`
    );
  }
  for (const name of [
    '20261217130001_office_create_item_restricted_parent.sql',
    '20261217130000_office_create_item_restricted_parent_v2.sql',
  ]) {
    const result = classifyOne(name, officeBytes);
    assert.deepEqual(result.reviewed, [], name);
    assert.deepEqual(result.refusals, [
      `${dir}/${name}: DO block is not supported`,
    ]);
  }
});
