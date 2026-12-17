// DELETE and UPDATE statements in PL/pgSQL loops over a query, whose rows
// decide what they change, for the production migration guard.
import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyMigrationSql } from './production-migration-sql-classify.mjs';
import { LOOP_CHANGE } from './production-migration-sql-loops.mjs';

const kinds = (sql) => classifyMigrationSql(sql).map(({ kind }) => kind);
const E = 'CREATE TABLE public.e (u int);';
// Every row of public.users that public.e, which is empty, lacks.
const ROWS = 'SELECT id FROM public.users EXCEPT SELECT u FROM public.e';
const DELETE = 'DELETE FROM public.users WHERE id =';
const block = (declare, body, label = '') =>
  `${E}\nDO $$ ${label} DECLARE ${declare} BEGIN ${body} END $$;`;
const { DeleteStmt, UpdateStmt } = LOOP_CHANGE;
const ROUTINE = `${E}\nCREATE FUNCTION public.f() RETURNS void LANGUAGE plpgsql AS $$ DECLARE r record; BEGIN FOR r IN ${ROWS} LOOP ${DELETE} r.id; END LOOP; END $$;`;
const TRIGGER = `${ROUTINE.replace('void', 'trigger')}\nCREATE TRIGGER tr AFTER INSERT OR UPDATE ON public.log FOR EACH ROW EXECUTE FUNCTION public.f();`;

for (const [name, kind, sql] of [
  [
    'a record',
    DeleteStmt,
    `${E}\nDO $$ DECLARE r record; BEGIN FOR r IN ${ROWS} LOOP ${DELETE} r.id; END LOOP; END $$;`,
  ],
  [
    'a table row variable',
    DeleteStmt,
    block(
      'r public.users%ROWTYPE;',
      `FOR r IN SELECT * FROM public.users LOOP ${DELETE} r.id; END LOOP;`
    ),
  ],
  [
    'a list of variables',
    DeleteStmt,
    block(
      'a int; b int;',
      `FOR a, b IN SELECT 1, id FROM public.users LOOP ${DELETE} b; END LOOP;`
    ),
  ],
  [
    'a record field',
    DeleteStmt,
    block(
      'r record;',
      `r := ROW(1); FOR r.f1, r.f2 IN SELECT 1, id FROM public.users LOOP ${DELETE} r.f2; END LOOP;`
    ),
  ],
  [
    'a labelled block',
    DeleteStmt,
    block(
      'r record;',
      `FOR r IN ${ROWS} LOOP ${DELETE} o.r.id; END LOOP;`,
      '<<o>>'
    ),
  ],
  [
    'an alias of an alias',
    DeleteStmt,
    block(
      'r record; q ALIAS FOR r; s ALIAS FOR q;',
      `FOR r IN ${ROWS} LOOP ${DELETE} s.id; END LOOP;`
    ),
  ],
  [
    'an alias declared before the one it names is reached',
    DeleteStmt,
    block(
      'r record; "S" ALIAS FOR r;',
      `FOR "S" IN ${ROWS} LOOP ${DELETE} r.id; END LOOP;`
    ),
  ],
  [
    'a cursor',
    DeleteStmt,
    block(`c CURSOR FOR ${ROWS};`, `FOR r IN c LOOP ${DELETE} r.id; END LOOP;`),
  ],
  [
    'the row a cursor is on',
    UpdateStmt,
    block(
      'c CURSOR FOR SELECT id FROM public.users;',
      'FOR r IN c LOOP UPDATE public.users SET x = 1 WHERE CURRENT OF c; END LOOP;'
    ),
  ],
  [
    'an array in the row of a loop around it',
    DeleteStmt,
    block(
      'r record; v int;',
      `FOR r IN SELECT ids FROM public.g LOOP FOREACH v IN ARRAY r.ids LOOP ${DELETE} v; END LOOP; END LOOP;`
    ),
  ],
  [
    'a range in the row of a loop around it',
    DeleteStmt,
    block(
      'r record;',
      `FOR r IN SELECT lo, hi FROM public.g LOOP FOR i IN r.lo..r.hi LOOP ${DELETE} i; END LOOP; END LOOP;`
    ),
  ],
  [
    'a constant EXECUTE query',
    DeleteStmt,
    block(
      'r record;',
      `FOR r IN EXECUTE '${ROWS}' LOOP ${DELETE} r.id; END LOOP;`
    ),
  ],
  [
    'an EXECUTE parameter',
    DeleteStmt,
    block(
      'r record;',
      `FOR r IN ${ROWS} LOOP EXECUTE '${DELETE} $1' USING r.id; END LOOP;`
    ),
  ],
  [
    'an array a query computes',
    DeleteStmt,
    block(
      'v int;',
      `FOREACH v IN ARRAY ARRAY(${ROWS}) LOOP ${DELETE} v; END LOOP;`
    ),
  ],
  [
    'a record field over an array a query computes',
    DeleteStmt,
    block(
      'r record;',
      `r := ROW(1); FOREACH r.f1 IN ARRAY ARRAY(${ROWS}) LOOP ${DELETE} r.f1; END LOOP;`
    ),
  ],
  [
    'an array an expression with a FROM clause computes',
    DeleteStmt,
    block(
      'v int;',
      `FOREACH v IN ARRAY array_agg(id) FROM public.users LOOP ${DELETE} v; END LOOP;`
    ),
  ],
  [
    'an upper bound an expression with a FROM clause computes',
    DeleteStmt,
    block(
      'n int;',
      `FOR i IN 1..max(id) FROM public.users LOOP ${DELETE} i; END LOOP;`
    ),
  ],
  [
    'an upper bound a query computes',
    DeleteStmt,
    block(
      'n int;',
      `FOR i IN 1..(SELECT max(id) FROM public.users) LOOP ${DELETE} i; END LOOP;`
    ),
  ],
  [
    'a lower bound a query computes',
    DeleteStmt,
    block(
      'n int;',
      `FOR i IN REVERSE (SELECT max(id) FROM public.users)..1 LOOP ${DELETE} i; END LOOP;`
    ),
  ],
  [
    'a step a query computes',
    DeleteStmt,
    block(
      'n int;',
      `FOR i IN 1..9 BY (SELECT min(id) FROM public.users) LOOP ${DELETE} i; END LOOP;`
    ),
  ],
  [
    'an outer loop, in a branch of an inner one',
    DeleteStmt,
    block(
      'r record; s record;',
      `FOR r IN ${ROWS} LOOP FOR s IN SELECT 1 LOOP IF true THEN ${DELETE} r.id; END IF; END LOOP; END LOOP;`
    ),
  ],
  [
    'the query of an inner loop',
    DeleteStmt,
    block(
      'r record; s record;',
      `FOR r IN ${ROWS} LOOP FOR s IN ${DELETE} r.id RETURNING id LOOP NULL; END LOOP; END LOOP;`
    ),
  ],
  [
    'a CTE',
    DeleteStmt,
    block(
      'r record;',
      `FOR r IN ${ROWS} LOOP WITH d AS (${DELETE} r.id RETURNING id) INSERT INTO public.e SELECT id FROM d; END LOOP;`
    ),
  ],
  [
    'another part of the statement',
    DeleteStmt,
    block(
      'r record;',
      `FOR r IN ${ROWS} LOOP WITH s AS (SELECT r.id AS i) DELETE FROM public.users USING s WHERE users.id = s.i; END LOOP;`
    ),
  ],
  [
    'an UPDATE condition',
    UpdateStmt,
    block(
      'r record;',
      `FOR r IN ${ROWS} LOOP UPDATE public.users SET email = NULL WHERE id = r.id; END LOOP;`
    ),
  ],
  [
    'an UPDATE value',
    UpdateStmt,
    block(
      'r record;',
      `FOR r IN ${ROWS} LOOP UPDATE public.users SET n = r.id WHERE id = 1; END LOOP;`
    ),
  ],
  ['a routine the file calls', DeleteStmt, `${ROUTINE}\nSELECT public.f();`],
  [
    'a trigger routine, in a file that writes its table',
    DeleteStmt,
    `${TRIGGER}\nINSERT INTO log VALUES (1);`,
  ],
  [
    'a trigger routine, beside a routine it calls that writes its table',
    DeleteStmt,
    `${TRIGGER}\nCREATE FUNCTION public.g() RETURNS void LANGUAGE sql AS $$ UPDATE public.log SET x = 1 WHERE id = 1 $$;\nSELECT public.g();`,
  ],
])
  test(`a change of the rows a loop query returns refuses: ${name}`, () => {
    assert.deepEqual(kinds(sql), [kind]);
  });

for (const run of ['OPEN c; CLOSE c;', 'FOR y IN c LOOP NULL; END LOOP;'])
  test(`a cursor declared in a loop refuses when it runs: ${run}`, () => {
    const cursor = (query) =>
      block(
        'r record;',
        `FOR r IN ${ROWS} LOOP DECLARE c CURSOR FOR ${query}; BEGIN ${run} END; END LOOP;`
      );
    assert.deepEqual(kinds(cursor(`${DELETE} r.id RETURNING id`)), [
      DeleteStmt,
    ]);
    assert.deepEqual(
      kinds(cursor('SELECT id FROM public.users WHERE id = r.id')),
      []
    );
  });

test('the finding is on the line of the statement, for each kind', () => {
  assert.deepEqual(
    classifyMigrationSql(
      `DO $$\nDECLARE r record;\nBEGIN\n  FOR r IN SELECT id FROM public.users LOOP\n    ${DELETE} r.id;\n    UPDATE public.users SET x = 1 WHERE id = r.id;\n  END LOOP;\nEND $$;`
    ),
    [
      { kind: DeleteStmt, line: 5 },
      { kind: UpdateStmt, line: 6 },
    ]
  );
});

test('a TRUNCATE in a loop refuses', () => {
  assert.deepEqual(
    kinds(
      block(
        'r record;',
        `FOR r IN ${ROWS} LOOP TRUNCATE public.users; END LOOP;`
      )
    ),
    ['truncate']
  );
});

for (const [name, sql] of [
  ['a routine nothing calls', ROUTINE],
  [
    'a trigger routine, in a file that writes another table',
    `${TRIGGER}\nINSERT INTO public.other VALUES (1);`,
  ],
  [
    'a trigger routine, beside a stored write of its table',
    `${TRIGGER}\nCREATE FUNCTION public.g() RETURNS void LANGUAGE sql AS $$ UPDATE public.log SET x = 1 WHERE id = 1 $$;`,
  ],
  [
    'a routine only a pg_cron job calls',
    `${ROUTINE}\nSELECT cron.schedule('f', '0 3 * * *', 'SELECT public.f()');`,
  ],
  [
    'rows inserted from a query loop',
    block(
      'r record;',
      `FOR r IN ${ROWS} LOOP INSERT INTO public.e VALUES (r.id); END LOOP;`
    ),
  ],
  [
    'constant bounds',
    block('n int;', `FOR i IN 1..10 LOOP ${DELETE} i; END LOOP;`),
  ],
  [
    'a constant array',
    block(
      'v int;',
      `FOREACH v IN ARRAY ARRAY[1, 2] LOOP ${DELETE} v; END LOOP;`
    ),
  ],
  [
    'a change that reads no loop variable',
    block(
      'r record;',
      `FOR r IN ${ROWS} LOOP UPDATE public.t SET x = t.r WHERE id = 1; END LOOP;`
    ),
  ],
  [
    'an EXECUTE parameter that reads no loop variable',
    block(
      'r record; v int := 1;',
      `FOR r IN ${ROWS} LOOP EXECUTE '${DELETE} $1' USING v; END LOOP;`
    ),
  ],
  [
    "the loop's own query, which reads the variable before the loop sets it",
    block(
      'v int := 1;',
      'FOR v IN UPDATE public.t SET x = 1 WHERE id = v RETURNING id LOOP NULL; END LOOP;'
    ),
  ],
  [
    'a change after the loop',
    block(
      'r record;',
      `FOR r IN ${ROWS} LOOP NULL; END LOOP; UPDATE public.t SET x = r.id WHERE id = 1;`
    ),
  ],
])
  test(`a change no loop query decides admits: ${name}`, () => {
    assert.deepEqual(kinds(sql), []);
  });

// Known limit, stated in the guard's output (see LIMITS in the guard): the
// same rows, under another variable or a parameter. Each empties
// public.users. A change that refuses one updates the output and the docs.
for (const sql of [
  block(
    'r record; v int;',
    `FOR r IN ${ROWS} LOOP v := r.id; ${DELETE} v; END LOOP;`
  ),
  `CREATE FUNCTION public.rm(v int) RETURNS void LANGUAGE sql AS $$ ${DELETE} v $$;\n${block('r record;', `FOR r IN ${ROWS} LOOP PERFORM public.rm(r.id); END LOOP;`)}`,
])
  test(`a value passed on is not followed: ${sql}`, () => {
    assert.deepEqual(kinds(sql), []);
  });
