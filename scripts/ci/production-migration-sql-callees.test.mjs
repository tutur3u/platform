// Routines pending migrations run as they apply, read from every migration
// that defines them, for the production migration guard. The orders in which
// files define one: production-migration-sql-callees-order.test.mjs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { earlierRoutines } from './production-migration-sql-callees.mjs';
import {
  classifyPending,
  MIGRATIONS_DIR,
} from './production-migration-sql-guard.mjs';

const LOOP =
  'DECLARE r record; BEGIN FOR r IN SELECT id FROM public.users LOOP';
const body = (inner) =>
  `LANGUAGE plpgsql AS $$ ${LOOP} ${inner} END LOOP; END $$;`;
const WIPE = body('DELETE FROM public.users WHERE id = r.id;');
const DELETE = 'LANGUAGE sql AS $$ DELETE FROM public.users WHERE id = 5 $$;';
const SAFE = 'LANGUAGE sql AS $$ SELECT 1 $$;';
const define = (name, rest = WIPE, args = '') =>
  `CREATE OR REPLACE FUNCTION ${name}(${args}) RETURNS void ${rest}`;

// `applied` and `sql` are the files applied and pending, in order.
function classify(applied, ...sql) {
  let loads = 0;
  const earlier = earlierRoutines(() => {
    loads += 1;
    return applied.map((source, i) => ({
      path: `${MIGRATIONS_DIR}/2025010100000${i}_a.sql`,
      source,
    }));
  });
  const files = new Map(
    sql.map((text, i) => [`${MIGRATIONS_DIR}/2026010100000${i}_b.sql`, text])
  );
  const { refusals, notices } = classifyPending(
    [...files.keys()].map((path) => ({ status: 'A', mode: '100644', path })),
    (path) => files.get(path),
    earlier
  );
  const short = (list) => list.map((item) => item.split('/').at(-1));
  return { refusals: short(refusals), notices: short(notices), loads };
}
// A trigger routine that loops, and a pending trigger on public.log.
const FIRED = define('public.f').replace('void', 'trigger');
const TRIGGER =
  'CREATE TRIGGER t BEFORE UPDATE ON public.log FOR EACH ROW EXECUTE FUNCTION public.f();';
const WRITE = 'UPDATE public.log SET x = 1 WHERE id = 5;';
// What the guard says of a run of public.f, defined in an applied file.
const from = (kind, label = 'public.f', i = 0) =>
  `runs ${label}, which 2025010100000${i}_a.sql defines with: ${kind}`;
const LOOPS = 'loop-delete (DELETE of the rows a loop query returns)';
const STORED =
  'stored-delete (DELETE in a routine or prepared statement these migrations run)';
const unread = (label, i = 0) =>
  `runs ${label}, which 2025010100000${i}_a.sql makes or renames in a way the guard cannot read`;
const at = (kinds, line = 1) =>
  kinds.map((kind) => `20260101000000_b.sql:${line}: ${kind}`);

for (const [name, applied, sql, label] of [
  ['a SELECT', [define('public.f')], 'SELECT public.f();'],
  [
    'a DO block',
    [define('public.f')],
    'DO $$ BEGIN PERFORM public.f(); END $$;',
  ],
  ['CALL', [`CREATE PROCEDURE public.f() ${WIPE}`], 'CALL public.f();'],
  ['a quoted name', [define('"public"."f"')], 'SELECT public.f();'],
  [
    'a comment in the definition',
    [define('/* (a) */ public -- b\n . f')],
    'SELECT public.f();',
  ],
  [
    'a pending routine the file calls',
    [define('public.f')],
    `${define('public.g', 'LANGUAGE sql AS $$ SELECT public.f() $$;')} SELECT public.g();`,
  ],
  [
    'a pending trigger routine that a pending write runs',
    [define('public.f')],
    'CREATE FUNCTION public.g() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM public.f(); RETURN NULL; END $$; CREATE TRIGGER t AFTER INSERT ON public.log EXECUTE FUNCTION public.g(); INSERT INTO public.log VALUES (1);',
  ],
  [
    'a field selection',
    [define('public.f', WIPE, 'u public.users')],
    'SELECT u.f FROM public.users u;',
    'f',
  ],
  [
    'a field selection in a BEGIN ATOMIC body the file calls',
    [define('public.f', WIPE, 'u public.users')],
    'CREATE FUNCTION public.g() RETURNS void LANGUAGE sql BEGIN ATOMIC SELECT u.f FROM public.users u; END; SELECT public.g();',
    'f',
  ],
  [
    'a policy',
    [define('public.f')],
    'CREATE POLICY p ON public.t USING (public.f());',
  ],
  ['a pending trigger that a write fires', [FIRED], `${TRIGGER} ${WRITE}`],
  [
    'a pending trigger that a routine the file calls fires',
    [FIRED],
    `${define('public.g', `LANGUAGE sql AS $$ ${WRITE} $$;`)} ${TRIGGER} SELECT public.g();`,
  ],
  [
    'a pending trigger that a statement prepared before it fires',
    [FIRED],
    `PREPARE p AS ${WRITE} ${TRIGGER} EXECUTE p;`,
  ],
  [
    'a pending trigger that the DO block making it fires',
    [FIRED],
    `DO $o$ BEGIN ${TRIGGER} ${WRITE} END $o$;`,
  ],
  [
    'a pending trigger that an applied routine fires',
    [FIRED, define('public.g', `LANGUAGE sql AS $$ ${WRITE} $$;`)],
    `${TRIGGER} SELECT public.g();`,
  ],
  ['a write before the trigger it fires', [FIRED], `${WRITE} ${TRIGGER}`],
])
  test(`a run of an applied routine that loops refuses: ${name}`, () => {
    assert.deepEqual(classify(applied, sql), {
      refusals: at([from(LOOPS, label), from('a DELETE', label)]),
      notices: [],
      loads: 1,
    });
  });

// Applied SQL that rebuilds public.f from its stored text, or fills its name
// in, without a CREATE the guard reads.
const patch = (target, run = 'EXECUTE d;') =>
  `DO $o$ DECLARE d text := pg_get_functiondef(${target}); BEGIN ${run} END $o$;`;
const REGPROC = "'public.f()'::regprocedure";
const fill = (text, ...args) =>
  `DO $o$ BEGIN EXECUTE format('${text}', ${args.join(', ')}); END $o$;`;

for (const [name, sql] of [
  ['its definition', patch(REGPROC)],
  ['a quoted name', patch(`'public."f"(uuid, text)'::regprocedure`)],
  ['a dollar-quoted name', patch('$$f$$::regproc')],
  [
    'a name before a computed list of types',
    patch("('public.f(' || a || ')')"),
  ],
  [
    'its body in pg_proc',
    "DO $o$ DECLARE b text; BEGIN SELECT prosrc INTO b FROM pg_proc WHERE proname = 'f'; EXECUTE b; END $o$;",
  ],
  [
    'a name right after another string',
    "DO $o$ DECLARE b text; BEGIN SELECT prosrc INTO b FROM pg_proc WHERE prosrc LIKE '%1%' AND 'f' = proname; EXECUTE b; END $o$;",
  ],
  [
    'its body in information_schema',
    "DO $o$ DECLARE b text; BEGIN SELECT routine_definition INTO b FROM information_schema.routines WHERE routine_name = 'f'; EXECUTE b; END $o$;",
  ],
  [
    'a CREATE with the name filled in',
    fill('CREATE FUNCTION %s() RETURNS void', "'public.f'"),
  ],
  [
    'a CREATE with an identifier filled in',
    fill('CREATE FUNCTION public.%I() RETURNS void', "'F'").replace(
      "'F'",
      "'f'"
    ),
  ],
  [
    'a rename with the name filled in',
    fill('ALTER FUNCTION public.g() RENAME TO %I', "'f'"),
  ],
])
  test(`a run of a routine that applied SQL rebuilds refuses: ${name}`, () => {
    for (const applied of [
      [define('public.f', SAFE), sql],
      [sql, define('public.f', SAFE)],
    ])
      assert.deepEqual(
        classify(applied, 'SELECT public.f();').refusals,
        at([unread('public.f', applied.indexOf(sql))])
      );
  });

// Applied SQL that reads the body of public.f and who may EXECUTE it, then
// does `more`. `privilege` is what it compares with privilege_type.
const check = (more = '', privilege = "'EXECUTE'") =>
  `DO $o$ DECLARE v text; BEGIN SELECT p.prosrc INTO v FROM pg_proc p, aclexplode(p.proacl) a WHERE p.proname = 'f' AND a.privilege_type = ${privilege} AND has_function_privilege('anon', 'public.f()'::regprocedure, 'EXECUTE'); ${more} END $o$;`;
const JOB = "PERFORM cron.schedule('j', '* * * * *',";

test('a run of a safe routine passes after applied SQL that checks who may EXECUTE it', () => {
  for (const sql of [check(), check().replaceAll('EXECUTE', 'execute')])
    assert.deepEqual(
      classify([define('public.f', SAFE), sql], 'SELECT public.f();').refusals,
      []
    );
});

for (const [name, sql] of [
  ['runs its body', check('EXECUTE v;')],
  ['runs a computed string', check("EXECUTE 'CREATE ' || v;")],
  ['runs a variable that holds EXECUTE', check("v := 'EXECUTE'; EXECUTE v;")],
  ['returns what a query it runs does', check('RETURN QUERY EXECUTE v;')],
  ['joins EXECUTE to a string after it', check('', "'EXECUTE' || ' v'")],
  ['joins a cast EXECUTE', check('', "'EXECUTE'::text || ' v'")],
  ['joins EXECUTE to a string before it', check('', "'x' || 'EXECUTE'")],
  ['joins EXECUTE to a string on the next line', check('', "'EXECUTE'\n' v'")],
  ['holds EXECUTE in a longer string', check('', "'EXECUTE v'")],
  ['holds EXECUTE twice in a string', check('', "'EXECUTE''EXECUTE'")],
  [
    'assigns EXECUTE to a variable of a command',
    check(`v := 'EXECUTE'; ${JOB} v || ' f');`),
  ],
  [
    'assigns EXECUTE to a variable named as the column',
    check(`privilege_type = 'EXECUTE'; ${JOB} privilege_type || ' f');`),
  ],
  [
    'passes EXECUTE to another routine',
    check("PERFORM format('%s %s', v, 'EXECUTE');"),
  ],
  [
    'asks for the privilege of a string it joins',
    check("PERFORM has_function_privilege('anon', v, 'EXECUTE' || v);"),
  ],
])
  test(`a run of a routine refuses after applied SQL that checks who may EXECUTE it and ${name}`, () => {
    assert.deepEqual(
      classify([define('public.f', SAFE), sql], 'SELECT public.f();').refusals,
      at([unread('public.f', 1)])
    );
  });

test('a rule that calls has_workspace_permission passes after its applied grants', () => {
  const file = '20261221080500_credits_r3_companion_acl.sql';
  const grants = readFileSync(
    new URL(`../../${MIGRATIONS_DIR}/${file}`, import.meta.url),
    'utf8'
  );
  const name = 'public.has_workspace_permission';
  const safe = define(name, SAFE, 'uuid, uuid, text');
  const rule = `CREATE POLICY p ON public.log FOR SELECT TO authenticated USING (${name}(ws_id, auth.uid(), 'x'));`;
  assert.deepEqual(classify([safe, grants], rule).refusals, []);
  const runs = grants.replace('end $$;', (end) => `execute 'select 1'; ${end}`);
  assert.notEqual(runs, grants);
  assert.deepEqual(
    classify([safe, runs], rule).refusals,
    at([unread(name, 1)])
  );
});

const run = (code) => `DO $o$ BEGIN EXECUTE ${code}; END $o$;`;
for (const [name, sql] of [
  ['in a string', run("'ALTER FUNCTION public.g() RENAME TO f'")],
  [
    'in a dollar-quoted string',
    run('$q$ALTER ROUTINE public.g() RENAME TO f$q$'),
  ],
  [
    'in a string a computed one follows',
    run("'ALTER FUNCTION public.g() RENAME TO f' || now()"),
  ],
  [
    'in a pg_cron command',
    "SELECT cron.schedule('j', '* * * * *', E'ALTER FUNCTION public.g()\\nRENAME TO f');",
  ],
  [
    'in a computed string, after a definition it reads',
    `${define('public.f', SAFE)} ${run("'CREATE OR REPLACE FUNCTION public.f() RETURNS void' || body")}`,
  ],
  [
    'by a schema move in a string',
    run("'ALTER FUNCTION a.f() SET SCHEMA public'"),
  ],
  [
    'in a string with an escape',
    run(
      "E'CREATE FUNCTION\\npublic.f() RETURNS void LANGUAGE sql AS ''DELETE FROM public.users'''"
    ),
  ],
  [
    'in a string in two parts',
    run(
      "'CREATE OR REPLACE ' || 'FUNCTION public.f() RETURNS void LANGUAGE sql AS ''DELETE FROM public.users'''"
    ),
  ],
])
  test(`a run of a name that applied SQL gives a routine ${name} refuses`, () => {
    assert.deepEqual(
      classify([define('public.f', SAFE), sql], 'SELECT public.f();').refusals,
      at([unread('public.f', 1)])
    );
    const other = sql.replace(/\bf\b/gu, 'h');
    assert.deepEqual(
      classify([define('public.f', SAFE), other], 'SELECT public.f();')
        .refusals,
      []
    );
  });

for (const [name, sql] of [
  ['reads its definition only', patch(REGPROC, 'RAISE NOTICE d;')],
  [
    'reads its definition and grants EXECUTE on it',
    `${patch(REGPROC, 'RAISE NOTICE d;')} GRANT EXECUTE ON FUNCTION public.f() TO service_role;`,
  ],
  [
    'calls it in SQL it adds to another routine',
    patch("'public.g()'::regprocedure", "EXECUTE d || 'public.f(a, b())';"),
  ],
  [
    'names it in a computed EXECUTE that makes no routine',
    fill('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', "'f'"),
  ],
])
  test(`a run of a safe routine passes after applied SQL that ${name}`, () => {
    assert.deepEqual(
      classify([define('public.f', SAFE), sql], 'SELECT public.f();').refusals,
      []
    );
  });

test('a routine only a filled-in CREATE makes refuses, also in a provided schema', () => {
  const sql = fill('CREATE FUNCTION auth.%I() RETURNS void', "'wipe'");
  assert.deepEqual(
    classify([sql], 'SELECT auth.wipe();').refusals,
    at([unread('auth.wipe')])
  );
});

const FILL = fill('CREATE FUNCTION auth.%I() RETURNS void', "'wipe'");
for (const [name, applied, sql] of [
  [
    'a provided routine, in a file that only rebuilds others',
    `${patch("'public.g()'::regprocedure")} SELECT 'email';`,
    'SELECT auth.email();',
  ],
  ['a column', `${FILL} SELECT 'id';`, 'SELECT u.id FROM public.users u;'],
  ['a built-in routine', `${FILL} SELECT 'now';`, 'SELECT pg_catalog.now();'],
])
  test(`a string in applied SQL does not refuse the name of ${name}`, () => {
    assert.deepEqual(classify([applied], sql).refusals, []);
  });

test('applied SQL that rebuilds routines does not make built-in names known', () => {
  const sql = patch("'now()'::regprocedure");
  assert.deepEqual(classify([sql], 'SELECT now();'), {
    refusals: [],
    notices: [],
    loads: 1,
  });
});

for (const [name, applied, sql] of [
  [
    'calls an applied one that deletes',
    [define('public.f')],
    define('public.g', 'LANGUAGE sql AS $$ SELECT public.f() $$;'),
  ],
  [
    'writes a table whose pending trigger deletes',
    [FIRED],
    `${define('public.g', `LANGUAGE sql AS $$ ${WRITE} $$;`)} ${TRIGGER}`,
  ],
])
  test(`a pg_cron command is a notice when its pending routine ${name}`, () => {
    const job = "SELECT cron.schedule('j', '* * * * *', 'SELECT public.g()');";
    const { refusals, notices } = classify(applied, `${sql} ${job}`);
    assert.deepEqual(refusals, []);
    const [deletes] = at([from('a DELETE')]);
    assert.ok(
      notices.includes(
        deletes.replace(': runs', ': schedules with pg_cron: runs')
      ),
      notices.join('\n')
    );
  });

test('a routine that an applied routine calls is read, also in a cycle', () => {
  const applied = [
    define(
      'public.f',
      body('UPDATE public.users SET x = 1 WHERE id = r.id; PERFORM public.g();')
    ),
    define('public.g', 'LANGUAGE sql AS $$ SELECT public.f() $$;'),
  ];
  assert.deepEqual(
    classify(applied, 'SELECT public.g();').refusals,
    at([from('loop-update (UPDATE of the rows a loop query returns)')])
  );
});

test('a pending routine that only an applied one calls is read', () => {
  const applied = [
    define('public.g', 'LANGUAGE sql AS $$ SELECT public.f() $$;'),
  ];
  assert.deepEqual(
    classify(applied, `${define('public.f')} SELECT public.g();`).refusals,
    at([LOOPS, STORED])
  );
});

for (const [name, applied, sql] of [
  [
    'only a stored routine calls it',
    [define('public.f')],
    define('public.g', 'LANGUAGE sql AS $$ SELECT public.f() $$;'),
  ],
  [
    'it only has the name of a column',
    [define('public.g')],
    'SELECT u.f FROM public.users u;',
  ],
])
  test(`a routine that loops admits when ${name}`, () => {
    assert.deepEqual(classify(applied, sql), {
      refusals: [],
      notices: [],
      loads: classify(applied, sql).loads,
    });
  });

test('a pending trigger beside a write of another table is a notice', () => {
  const sql = 'UPDATE public.log_view SET x = 1 WHERE id = 5;';
  const writer = define('public.w', `LANGUAGE sql AS $$ ${sql} $$;`);
  for (const [applied, run] of [
    [[FIRED], sql],
    [[FIRED, writer], 'SELECT public.w();'],
    [[FIRED], `${writer} SELECT public.w();`],
  ])
    assert.deepEqual(classify(applied, `${TRIGGER} ${run}`), {
      refusals: [],
      notices: at(
        [from(LOOPS), from('a DELETE')].map(
          (kind) => `makes a trigger on public.log that ${kind}`
        )
      ),
      loads: 1,
    });
  const safe = define('public.f', SAFE).replace('void', 'trigger');
  assert.deepEqual(classify([safe], `${TRIGGER} ${sql}`).notices, []);
  assert.deepEqual(
    classify([FIRED], `${TRIGGER} SELECT 1; ${writer}`).notices,
    []
  );
});

for (const [name, sql] of [
  ['a call', `${define('public.f', DELETE)} SELECT public.f();`],
  ['a call before it', `SELECT public.f(); ${define('public.f', DELETE)}`],
  [
    'a prepared statement',
    'PREPARE p AS DELETE FROM public.users WHERE id = 5; EXECUTE p;',
  ],
  [
    'a setting that changes what it reads',
    `${define('public.f', DELETE)} SET search_path = other; SELECT public.f();`,
  ],
  [
    'a setting that changes what a prepared statement reads',
    "PREPARE p AS DELETE FROM public.users WHERE id = 5; SELECT set_config('search_path', 'other', false); EXECUTE p;",
  ],
  [
    'a pending trigger',
    `${define('public.f', DELETE).replace('void', 'trigger')} ${TRIGGER} ${WRITE}`,
  ],
])
  test(`a DELETE stored in a pending migration that runs it refuses: ${name}`, () => {
    assert.deepEqual(classify([], sql).refusals, at([STORED]));
  });

test('a DELETE that pending migrations only store admits', () => {
  for (const sql of [
    define('public.f', DELETE),
    'PREPARE p AS DELETE FROM public.users WHERE id = 5;',
  ])
    assert.deepEqual(classify([], sql).refusals, []);
});

test('a routine that no migration defines refuses, named with a schema', () => {
  const missing = (label) => `runs ${label}, which no migration defines`;
  assert.deepEqual(classify([], 'SELECT public.f();\nSELECT public.f();'), {
    refusals: at([missing('public.f')]),
    notices: [],
    loads: 1,
  });
  // Through a routine it found.
  const through = define(
    'public.g',
    'LANGUAGE sql AS $$ SELECT private.h() $$;'
  );
  assert.deepEqual(
    classify([through], 'SELECT public.g();').refusals,
    at([missing('private.h')])
  );
  // Without one, it may be built in, which the guard knows of only some.
  assert.deepEqual(classify([], 'SELECT f(), now();'), {
    refusals: [],
    notices: at([missing('f')]),
    loads: 1,
  });
  assert.deepEqual(
    classify([], 'SELECT pg_catalog.f(), auth.uid(), now();').notices,
    []
  );
});

test('a built-in name that a migration defines is read', () => {
  for (const name of ['now', 'extensions.now'])
    assert.deepEqual(
      classify([define(name)], 'SELECT now();').refusals,
      at([from(LOOPS, 'now'), from('a DELETE', 'now')])
    );
});

test('a definition the guard cannot read refuses', () => {
  const inDo = `DO $o$ BEGIN EXECUTE '${define('public.f', SAFE)}'; END $o$;`;
  const refusals = (applied, sql = 'SELECT public.f();') =>
    classify(applied, sql).refusals;
  const safe = define('public.f', SAFE);
  assert.deepEqual(refusals([inDo]), at([unread('public.f')]));
  assert.deepEqual(refusals([safe, inDo]), at([unread('public.f', 1)]));
  assert.deepEqual(refusals([inDo, safe]), at([unread('public.f')]));
  assert.deepEqual(
    refusals([inDo], `${safe} SELECT public.f();`),
    at([unread('public.f')])
  );
  // One whose statement the guard reads in part.
  assert.deepEqual(
    refusals([define('public.f', "LANGUAGE sql AS $$ SELECT E'\\'' $$;")]),
    at([unread('public.f')])
  );
  assert.deepEqual(
    refusals([
      'CREATE FUNCTION public.f() RETURNS void LANGUAGE plpython3u AS $$ x $$;',
    ]),
    at([from('unknown (LANGUAGE plpython3u routine)')])
  );
  assert.deepEqual(
    refusals([
      safe,
      "COMMENT ON FUNCTION public.f() IS 'x'; GRANT EXECUTE ON FUNCTION public.f() TO anon;",
    ]),
    []
  );
});

test('a definition whose name is written with comments is read', () => {
  for (const name of ['public.f/* a */', 'public /* /* a */ */ . f -- b\n '])
    assert.deepEqual(
      classify(
        [define(name, DELETE), define('public.f', SAFE)],
        'SELECT public.f();'
      ).refusals,
      at([from('a DELETE')])
    );
});

test('definitions that refuse for one reason are told once', () => {
  assert.deepEqual(
    classify([define('public.f', DELETE), FIRED], 'SELECT public.f();')
      .refusals,
    at([
      'runs public.f, which 20250101000000_a.sql (and 1 more) defines with: a DELETE',
      from(LOOPS, 'public.f', 1),
    ])
  );
});

test('a name a pending file gives a routine refuses when it runs', () => {
  assert.deepEqual(
    classify(
      [define('public.k', SAFE)],
      'ALTER FUNCTION public.k() RENAME TO f; SELECT public.f();'
    ).refusals,
    at(['runs public.f, a name pending 20260101000000_b.sql gives a routine'])
  );
});

for (const [name, statement, kinds] of [
  ['TRUNCATE', 'TRUNCATE public.users;', ['truncate']],
  [
    'a DELETE with a filter',
    'DELETE FROM public.users WHERE id = 5;',
    ['a DELETE'],
  ],
  [
    'a DELETE without a filter',
    'DELETE FROM public.users;',
    ['delete-all', 'a DELETE'],
  ],
  [
    'a computed EXECUTE',
    "EXECUTE format('DELETE FROM public.users WHERE id = %L', 1);",
    ['unknown (EXECUTE of a computed string)'],
  ],
])
  test(`an applied routine with ${name} refuses once it runs`, () => {
    const applied = [
      define('public.f', `LANGUAGE plpgsql AS $$ BEGIN ${statement} END $$;`),
    ];
    assert.deepEqual(classify(applied, 'SELECT public.f();'), {
      refusals: at(kinds.map((kind) => from(kind))),
      notices: [],
      loads: 1,
    });
    assert.deepEqual(classify(applied, 'SELECT 1;').refusals, []);
  });

test('a routine that a parameter default of an applied one calls is read', () => {
  const applied = [
    define('public.f').replace('void', 'int'),
    define('public.h', SAFE, 'a int DEFAULT public.f()'),
  ];
  assert.deepEqual(
    classify(applied, 'SELECT public.h();').refusals,
    at([from(LOOPS), from('a DELETE')])
  );
});

test('a pending trigger that a later file fires refuses at the write', () => {
  assert.deepEqual(
    classify([FIRED], TRIGGER, WRITE).refusals,
    [from(LOOPS), from('a DELETE')].map(
      (kind) => `20260101000001_b.sql:1: ${kind}`
    )
  );
});

test('a rolled back statement refuses', () => {
  for (const sql of [
    `BEGIN; ${define('public.f', SAFE)} ROLLBACK;`,
    `BEGIN; SAVEPOINT s; ${define('public.f', SAFE)} ROLLBACK TO s; COMMIT;`,
  ])
    assert.deepEqual(
      classify([], sql).refusals,
      at(['unknown (TransactionStmt)'])
    );
});

const root = fileURLToPath(new URL('../../', import.meta.url));
const AUDITED = [
  '20230707135705_remote_commit',
  '20240227020600_remote_schema',
  '20240501095759_remote_schema',
].map((name) => readFileSync(`${root}${MIGRATIONS_DIR}/${name}.sql`, 'utf8'));
for (const routine of ['enable', 'disable'])
  test(`audit.${routine}_tracking runs, but only as the migrations define it`, () => {
    const sql = `SELECT audit.${routine}_tracking('public.t'::regclass);`;
    assert.deepEqual(classify(AUDITED, sql).refusals, []);
    const label = `audit.${routine}_tracking`;
    const computed = from('unknown (EXECUTE of a computed string)', label, 2);
    const edited = AUDITED.with(2, AUDITED[2].replaceAll('%s', '%s '));
    assert.notEqual(edited[2], AUDITED[2]);
    assert.deepEqual(classify(edited, sql).refusals, at([computed]));
  });

test('the applied migrations are read only for a call', () => {
  assert.equal(classify([], 'CREATE TABLE public.t (id int);').loads, 0);
});
