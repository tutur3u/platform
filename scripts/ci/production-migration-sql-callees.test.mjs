// Routines pending migrations call but do not define, read from the
// migrations already applied, for the production migration guard.
import assert from 'node:assert/strict';
import test from 'node:test';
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
const FOUND =
  'loop-delete (DELETE of the rows a loop query returns) in public.f, defined in 20250101000000_a.sql';

for (const [name, applied, ...sql] of [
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
    'a later file that defines it safely under other types',
    [define('public.f'), define('public.f', SAFE, 'a int')],
    'SELECT public.f();',
  ],
  [
    'a later file that defines its name in another schema',
    [define('public.f'), define('private.f', SAFE)],
    'SELECT public.f();',
  ],
  [
    'a pending routine of that name in another schema',
    [define('public.f')],
    `${define('private.f', SAFE)}\nSELECT public.f();`,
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
    'the file replaces it after the call',
    [define('public.f')],
    `SELECT public.f(); ${define('public.f', SAFE)}`,
  ],
  [
    'a later file replaces it',
    [define('public.f')],
    'SELECT public.f();',
    define('public.f', SAFE),
  ],
  [
    'the file defines its name for other types before the call',
    [define('public.f')],
    `${define('public.f', SAFE, 'n int')} SELECT public.f();`,
  ],
  [
    'a DO block may replace it',
    [define('public.f')],
    `DO $o$ BEGIN IF random() > 1 THEN ${define('public.f', SAFE)} END IF; END $o$; SELECT public.f();`,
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
])
  test(`a call of an applied routine that loops refuses: ${name}`, () => {
    assert.deepEqual(classify(applied, ...sql), {
      refusals: [`20260101000000_b.sql:1: ${FOUND}`].map((text) =>
        name === 'a pending routine of that name in another schema'
          ? text.replace(':1:', ':2:')
          : text
      ),
      notices: [],
      loads: 1,
    });
  });

test('an unqualified call is looked up in every schema', () => {
  assert.deepEqual(classify([define('private.f')], 'SELECT f();').refusals, [
    `20260101000000_b.sql:1: ${FOUND.replace('public.f', 'f')}`,
  ]);
});

test('a routine moved to another schema is found by its name', () => {
  const applied = [
    define('public.f'),
    'ALTER FUNCTION public.f() SET SCHEMA private;',
  ];
  assert.equal(classify(applied, 'SELECT private.f();').refusals.length, 1);
});

test('a routine that an applied routine calls is read, also in a cycle', () => {
  const applied = [
    `${define('public.f', body('UPDATE public.users SET x = 1 WHERE id = r.id; PERFORM public.g();'))}`,
    define('public.g', 'LANGUAGE sql AS $$ SELECT public.f() $$;'),
  ];
  assert.deepEqual(classify(applied, 'SELECT public.g();').refusals, [
    '20260101000000_b.sql:1: loop-update (UPDATE of the rows a loop query returns) in public.f, defined in 20250101000000_a.sql',
  ]);
});

test('a pending routine that only an applied one calls is read', () => {
  const applied = [
    define('public.g', 'LANGUAGE sql AS $$ SELECT public.f() $$;'),
  ];
  assert.deepEqual(
    classify(applied, `${define('public.f')} SELECT public.g();`).refusals,
    [
      '20260101000000_b.sql:1: loop-delete (DELETE of the rows a loop query returns)',
    ]
  );
});

for (const [name, applied, sql] of [
  [
    'the latest definition has no loop',
    [define('public.f'), define('public.f', SAFE)],
    'SELECT public.f();',
  ],
  [
    'the pending files replace it',
    [define('public.f')],
    `${define('public.f', SAFE)} SELECT public.f();`,
  ],
  [
    'the pending files replace one of its signatures and it has no other',
    [define('public.f', WIPE, 'a int')],
    `${define('public.f', SAFE, 'b integer, OUT c text')} SELECT public.f(1);`,
  ],
  [
    'a pending trigger runs it but nothing writes its table',
    [FIRED],
    `${TRIGGER} UPDATE public.other SET x = 1 WHERE id = 5;`,
  ],
  ['the write comes before the trigger', [FIRED], `${WRITE} ${TRIGGER}`],
  [
    'the pending files replace what their trigger runs',
    [FIRED],
    `${define('public.f', SAFE).replace('void', 'trigger')} ${TRIGGER} ${WRITE}`,
  ],
  [
    'only a stored routine calls it',
    [define('public.f')],
    define('public.g', 'LANGUAGE sql AS $$ SELECT public.f() $$;'),
  ],
  [
    'it has the name, not the schema, of one the pending files make',
    [define('private.f')],
    `${define('public.f', SAFE)} SELECT public.f();`,
  ],
  [
    'only a routine of that name in another schema loops',
    [define('private.f'), define('public.f', SAFE)],
    'SELECT public.f();',
  ],
])
  test(`a call admits when ${name}`, () => {
    assert.deepEqual(classify(applied, sql).refusals, []);
  });

test('a pending loop that runs has one finding', () => {
  assert.deepEqual(
    classify([], `${define('public.f')}\nSELECT public.f();`).refusals,
    [
      '20260101000000_b.sql:1: loop-delete (DELETE of the rows a loop query returns)',
    ]
  );
});

test('a routine no migration defines, or one it cannot read, is a notice', () => {
  const label = 'whose body the guard did not find in a migration';
  assert.deepEqual(classify([], 'SELECT public.f();\nSELECT public.f();'), {
    refusals: [],
    notices: [`20260101000000_b.sql:1: calls public.f, ${label}`],
    loads: 1,
  });
  const unread = `CREATE FUNCTION public.f() RETURNS void LANGUAGE plpython3u AS $$ x $$;`;
  assert.equal(classify([unread], 'SELECT public.f();').notices.length, 1);
  // Through a routine it found, and not for built-in or unqualified names.
  const through = define(
    'public.g',
    'LANGUAGE sql AS $$ SELECT private.h() $$;'
  );
  assert.deepEqual(classify([through], 'SELECT public.g();').notices, [
    `20260101000000_b.sql:1: calls private.h, ${label}`,
  ]);
  assert.deepEqual(
    classify([], 'SELECT pg_catalog.now(), auth.uid(), now();').notices,
    []
  );
});

test('a replacement that is rolled back refuses', () => {
  const back = (...parts) => classify([define('public.f')], parts.join(' '));
  const safe = define('public.f', SAFE);
  for (const { refusals } of [
    back('BEGIN;', safe, 'ROLLBACK; SELECT public.f();'),
    back(
      'BEGIN; SAVEPOINT s;',
      safe,
      'ROLLBACK TO s; SELECT public.f(); COMMIT;'
    ),
  ])
    assert.deepEqual(refusals, [
      '20260101000000_b.sql:1: unknown (TransactionStmt)',
    ]);
  assert.deepEqual(
    back('BEGIN;', safe, 'SELECT public.f(); COMMIT;').refusals,
    []
  );
});

test('a definition the guard cannot read is a notice', () => {
  const inDo = `DO $o$ BEGIN EXECUTE '${define('public.f', SAFE)}'; END $o$;`;
  const notices = (...applied) =>
    classify(applied, 'SELECT public.f();').notices.length;
  assert.equal(notices(define('public.f', SAFE), inDo), 1);
  assert.equal(notices(inDo), 1);
  assert.equal(
    notices(
      define('public.f', SAFE),
      "COMMENT ON FUNCTION public.f() IS 'x'; GRANT EXECUTE ON FUNCTION public.f() TO anon;"
    ),
    0
  );
  // A later definition may be of another signature.
  assert.equal(notices(inDo, define('public.f', SAFE)), 1);
  assert.equal(
    classify([inDo], `${define('public.f', SAFE)} SELECT public.f();`).notices
      .length,
    1
  );
});

for (const [name, statement, kind] of [
  ['TRUNCATE', 'TRUNCATE public.users;', 'truncate'],
  ['a DELETE without a filter', 'DELETE FROM public.users;', 'delete-all'],
  [
    'a computed EXECUTE',
    "EXECUTE format('DELETE FROM public.users WHERE id = %L', 1);",
    'unknown (EXECUTE of a computed string)',
  ],
])
  test(`an applied routine with ${name} is a notice once it runs`, () => {
    const applied = [
      define('public.f', `LANGUAGE plpgsql AS $$ BEGIN ${statement} END $$;`),
    ];
    assert.deepEqual(classify(applied, 'SELECT public.f();'), {
      refusals: [],
      notices: [
        `20260101000000_b.sql:1: calls public.f, defined in 20250101000000_a.sql, which holds: ${kind}`,
      ],
      loads: 1,
    });
    assert.deepEqual(classify(applied, 'SELECT 1;').notices, []);
  });

test('an applied DELETE that reads what a pending file makes is a notice', () => {
  const applied = [
    define(
      'public.f',
      'LANGUAGE sql AS $$ DELETE FROM public.users WHERE id NOT IN (SELECT u FROM public.e) $$;'
    ),
  ];
  assert.deepEqual(
    classify(applied, 'CREATE TABLE public.e (u int); SELECT public.f();'),
    {
      refusals: [],
      notices: [
        '20260101000000_b.sql:1: calls public.f, defined in 20250101000000_a.sql, which holds: delete-all (DELETE filtered by a relation a pending migration makes)',
      ],
      loads: 1,
    }
  );
  assert.deepEqual(classify(applied, 'SELECT public.f();').notices, []);
});

test('a routine that a parameter default of an applied one calls is read', () => {
  const applied = [
    define('public.f').replace('void', 'int'),
    define('public.h', SAFE, 'a int DEFAULT public.f()'),
  ];
  assert.deepEqual(classify(applied, 'SELECT public.h();').refusals, [
    `20260101000000_b.sql:1: ${FOUND}`,
  ]);
});

for (const [name, sql] of [
  [
    'reads a table it makes',
    'CREATE TABLE public.e (u int); CREATE FUNCTION public.g() RETURNS void LANGUAGE sql AS $$ DELETE FROM public.users WHERE id NOT IN (SELECT u FROM public.e) $$;',
  ],
  [
    'reads a column it adds',
    'ALTER TABLE public.users ADD COLUMN stale boolean NOT NULL DEFAULT true; CREATE FUNCTION public.g() RETURNS void LANGUAGE sql AS $$ DELETE FROM public.users WHERE stale $$;',
  ],
])
  test(`a pending DELETE that only an applied routine runs refuses when it ${name}`, () => {
    const applied = [
      define('public.h', 'LANGUAGE sql AS $$ SELECT public.g() $$;'),
    ];
    const { refusals } = classify(applied, `${sql} SELECT public.h();`);
    assert.ok(refusals.length > 0);
    assert.deepEqual(
      refusals,
      classify([], `${sql} SELECT public.g();`).refusals
    );
  });

test('a pending trigger that a later file fires refuses at the write', () => {
  assert.deepEqual(classify([FIRED], TRIGGER, WRITE).refusals, [
    `20260101000001_b.sql:1: ${FOUND}`,
  ]);
});

test('a call before the routine is defined is a notice', () => {
  assert.equal(
    classify([], `SELECT public.f(); ${define('public.f', SAFE)}`).notices
      .length,
    1
  );
  assert.deepEqual(
    classify([], `${define('public.f', SAFE)} SELECT public.f();`).notices,
    []
  );
  assert.equal(
    classify([], `${define('private.f', SAFE)} SELECT public.f();`).notices
      .length,
    1
  );
  // PostgreSQL looks a routine's calls up when it runs.
  const caller = define(
    'public.g',
    'LANGUAGE plpgsql AS $$ BEGIN PERFORM public.f(); END $$;'
  );
  assert.deepEqual(
    classify([], `${caller} ${define('public.f', SAFE)} SELECT public.g();`)
      .notices,
    []
  );
});

test('the applied migrations are read only for a call', () => {
  assert.equal(classify([], 'CREATE TABLE public.t (id int);').loads, 0);
});
