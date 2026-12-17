// Which definition of a routine runs: every way a pending migration reaches
// one, against every order in which the files define it. PostgreSQL runs the
// definition that exists at the time of the call, so the production migration
// guard must refuse or print a notice when a definition with a loop may run.
import assert from 'node:assert/strict';
import test from 'node:test';
import { earlierRoutines } from './production-migration-sql-callees.mjs';
import {
  classifyPending,
  MIGRATIONS_DIR,
} from './production-migration-sql-guard.mjs';

const define = (name, body, args = '') =>
  `CREATE OR REPLACE FUNCTION ${name}(${args}) RETURNS void ${body}`;
const LOOP =
  'LANGUAGE plpgsql AS $$ DECLARE r record; BEGIN FOR r IN SELECT id FROM public.users LOOP DELETE FROM public.users WHERE id = r.id; END LOOP; END $$;';
const SAFE = 'LANGUAGE sql AS $$ SELECT 1 $$;';
const calls = (name) => `LANGUAGE sql AS $$ SELECT ${name}() $$;`;
const trigger = (name) =>
  `CREATE TRIGGER t BEFORE INSERT ON public.log FOR EACH ROW EXECUTE FUNCTION ${name}();`;
const INSERT = 'INSERT INTO public.log VALUES (1);';
const cron = (command) =>
  `SELECT cron.schedule('j', '* * * * *', '${command}');`;
const OLD = define('public.f', LOOP);
const NEW = define('public.f', SAFE);
const PERFORM = 'DO $o$ BEGIN PERFORM public.f(); END $o$;';

// [route, applied files, what the pending file makes first, what it runs]
const ROUTES = [
  ['a call', [], '', 'SELECT public.f();'],
  ['an unqualified call', [], '', 'SELECT f();'],
  ['a DO block', [], '', PERFORM],
  ['EXECUTE', [], '', "DO $o$ BEGIN EXECUTE 'SELECT public.f()'; END $o$;"],
  [
    'a pending routine',
    [],
    define('public.g', calls('public.f')),
    'SELECT public.g();',
  ],
  [
    'applied routines',
    [
      define('public.g', calls('public.f')),
      define('public.h', calls('public.g')),
    ],
    '',
    'SELECT public.h();',
  ],
  ['a prepared statement', [], 'PREPARE p AS SELECT public.f();', 'EXECUTE p;'],
  [
    'a column default',
    [],
    '',
    'ALTER TABLE public.t ADD COLUMN y int DEFAULT public.f();',
  ],
  ['a pending trigger', [], trigger('public.f'), INSERT],
  [
    'a pending trigger routine',
    [],
    `CREATE FUNCTION public.g() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM public.f(); RETURN NEW; END $$; ${trigger('public.g')}`,
    INSERT,
  ],
  [
    'a pending trigger, by a write in an applied routine',
    [define('public.w', `LANGUAGE sql AS $$ ${INSERT} $$;`)],
    trigger('public.f'),
    'SELECT public.w();',
  ],
  ['a pg_cron command', [], '', cron('SELECT public.f()')],
  [
    'a pg_cron DO block',
    [],
    '',
    cron('DO $o$ BEGIN PERFORM public.f(); END $o$'),
  ],
];
const inCron = (route) => route.includes('pg_cron');
const RENAMES =
  'ALTER FUNCTION public.f() RENAME TO z; ALTER FUNCTION public.k() RENAME TO f;';

// [order, verdict, (make, run) => [applied files, pending files]]. A pg_cron
// command is a notice wherever a call refuses.
const ORDERS = [
  ['only applied', 'refused', (make, run) => [[OLD], [make + run]]],
  [
    'replaced by the next file',
    'refused',
    (make, run) => [[OLD], [make || 'SELECT 1;', run, NEW]],
  ],
  [
    'beside a pending one for other types',
    'refused',
    (make, run) => [[OLD], [define('public.f', SAFE, 'n int') + make + run]],
  ],
  [
    'beside a pending one in another schema',
    'refused',
    (make, run) => [[OLD], [define('private.f', SAFE) + make + run]],
  ],
  [
    'beside a newer applied one for other types',
    'refused',
    (make, run) => [[OLD, define('public.f', SAFE, 'n int')], [make + run]],
  ],
  [
    'replaced in a DO block that may not do so',
    'refused',
    (make, run) => [
      [OLD],
      [`DO $q$ BEGIN IF false THEN ${NEW} END IF; END $q$; ${make}${run}`],
    ],
  ],
  [
    'replaced in a DO block of an earlier pending file that may not do so',
    'refused',
    (make, run) => [
      [OLD],
      [`DO $q$ BEGIN IF false THEN ${NEW} END IF; END $q$;`, make + run],
    ],
  ],
  [
    'under a name a pending file gives it',
    'notice',
    (make, run) => [[NEW, define('public.k', LOOP)], [RENAMES + make + run]],
  ],
  [
    'under a name an applied file gave it',
    'notice',
    (make, run) => [[NEW, define('public.k', LOOP), RENAMES], [make + run]],
  ],
  ...[
    ['renamed', [define('public.k', LOOP), RENAMES.split('; ')[1]]],
    ['made in a DO block', [`DO $q$ BEGIN EXECUTE '${OLD}'; END $q$;`]],
    [
      'moved',
      [
        define('private.f', LOOP),
        'ALTER FUNCTION private.f() SET SCHEMA public;',
      ],
    ],
  ].flatMap(([how, applied]) => [
    [
      `${how} by an applied file, beside a newer one for other types`,
      'notice',
      (make, run) => [
        [...applied, define('public.f', SAFE, 'n int')],
        [make + run],
      ],
    ],
    [
      `${how} by an applied file, beside an older one for other types`,
      'notice',
      (make, run) => [
        [define('public.f', SAFE, 'n int'), ...applied],
        [make + run],
      ],
    ],
    [
      `${how} by an applied file, beside a pending one for other types`,
      'notice',
      (make, run) => [
        applied,
        [define('public.f', SAFE, 'n int') + make + run],
      ],
    ],
    [
      `${how} by an applied file, beside a pending one in another schema`,
      'notice',
      (make, run) => [applied, [define('private.f', SAFE) + make + run]],
    ],
  ]),
  [
    'moved by an applied file that wraps it',
    'notice',
    (make, run) => [
      [
        OLD,
        `ALTER FUNCTION public.f() SET SCHEMA private; ${define('public.f', calls('private.f'))}`,
      ],
      [make + run],
    ],
  ],
  [
    'beside a pending one whose schema the search_path decides',
    'refused',
    (make, run) => [
      [OLD],
      [`SET search_path = private, public; ${define('f', SAFE)} ${make}${run}`],
    ],
  ],
  [
    'made by an applied DO block',
    'notice',
    (make, run) => [
      [NEW, `DO $q$ BEGIN EXECUTE '${OLD}'; END $q$;`],
      [make + run],
    ],
  ],
  [
    'replaced by an earlier pending file',
    'passed',
    (make, run) => [[OLD], [NEW, make + run]],
  ],
  ['replaced first', 'passed', (make, run) => [[OLD], [NEW + make + run]]],
  [
    'replaced in an applied file',
    'passed',
    (make, run) => [[OLD, NEW], [make + run]],
  ],
];

const paths = (year, files) =>
  files.map((source, i) => ({
    path: `${MIGRATIONS_DIR}/${year}010100000${i}_a.sql`,
    source,
  }));
function verdict(applied, sql) {
  const files = new Map(
    paths(2026, sql).map((file) => [file.path, file.source])
  );
  const { refusals, notices } = classifyPending(
    [...files.keys()].map((path) => ({ status: 'A', mode: '100644', path })),
    (path) => files.get(path),
    earlierRoutines(() => paths(2025, applied))
  );
  if (refusals.some((text) => text.includes('loop-delete'))) return 'refused';
  assert.deepEqual(refusals, []);
  return notices.length > 0 ? 'notice' : 'passed';
}

for (const [order, expected, files] of ORDERS)
  for (const [route, before, make, run] of ROUTES)
    test(`a looping routine ${order}, run by ${route}: ${expected}`, () => {
      const [applied, pending] = files(make, run);
      const found = verdict([...before, ...applied], pending);
      // A moved routine may be found by its name, and then refuses.
      if (order.startsWith('moved')) assert.notEqual(found, 'passed');
      else if (inCron(route) && expected === 'refused')
        assert.equal(found, 'notice');
      else assert.equal(found, expected);
    });

for (const [route, before, make, run] of ROUTES)
  test(`a looping routine replaced later in its file, run by ${route}`, () => {
    // pg_cron sees the file's last definition.
    assert.equal(
      verdict([...before, OLD], [make + run + NEW]),
      inCron(route) ? 'passed' : 'refused'
    );
  });

test('a loop in a pg_cron command is a notice', () => {
  const command = cron(
    'DO $o$ DECLARE r record; BEGIN FOR r IN SELECT id FROM public.users LOOP DELETE FROM public.users WHERE id = r.id; END LOOP; END $o$'
  );
  assert.equal(verdict([], [command]), 'notice');
});
