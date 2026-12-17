// Which definition of a routine runs depends on the order files apply in, its
// types, its schema and renames. The production migration guard reads every
// definition of the name instead, so each way a pending migration reaches a
// routine must refuse under each order in which the files define it.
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
const WIPE = 'LANGUAGE sql AS $$ DELETE FROM public.users WHERE id = 5 $$;';
const SAFE = 'LANGUAGE sql AS $$ SELECT 1 $$;';
const calls = (name) => `LANGUAGE sql AS $$ SELECT ${name}() $$;`;
const trigger = (name) =>
  `CREATE TRIGGER t BEFORE INSERT ON public.log FOR EACH ROW EXECUTE FUNCTION ${name}();`;
const INSERT = 'INSERT INTO public.log VALUES (1);';
const cron = (command) =>
  `SELECT cron.schedule('j', '* * * * *', '${command}');`;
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
const RENAMES =
  'ALTER FUNCTION public.f() RENAME TO z; ALTER FUNCTION public.k() RENAME TO f;';
const EARLIER = 'in an earlier pending file';
const OTHER_TYPES = define('public.f', SAFE, 'n int');

// [order, (body, make, run) => [applied files, pending files], unread]: one
// definition has `body`, and the others are safe. The guard cannot read an
// `unread` one, so it refuses whatever the body holds.
const ORDERS = [
  [
    'only applied',
    (body, make, run) => [[define('public.f', body)], [make + run]],
  ],
  [
    'only pending',
    (body, make, run) => [[], [define('public.f', body) + make + run]],
  ],
  [EARLIER, (body, make, run) => [[], [define('public.f', body), make + run]]],
  [
    'replaced by an earlier pending file',
    (body, make, run) => [[define('public.f', body)], [NEW, make + run]],
  ],
  [
    'replaced first',
    (body, make, run) => [[define('public.f', body)], [NEW + make + run]],
  ],
  [
    'replaced later in the file',
    (body, make, run) => [[define('public.f', body)], [make + run + NEW]],
  ],
  [
    'replaced by the next file',
    (body, make, run) => [[define('public.f', body)], [make + run, NEW]],
  ],
  [
    'replaced in an applied file',
    (body, make, run) => [[define('public.f', body), NEW], [make + run]],
  ],
  [
    'that replaced a safe one',
    (body, make, run) => [[NEW, define('public.f', body)], [make + run]],
  ],
  [
    'beside a pending one for other types',
    (body, make, run) => [
      [define('public.f', body)],
      [OTHER_TYPES + make + run],
    ],
  ],
  [
    'beside a pending one in another schema',
    (body, make, run) => [
      [define('public.f', body)],
      [define('private.f', SAFE) + make + run],
    ],
  ],
  [
    'beside a pending one whose schema the search_path decides',
    (body, make, run) => [
      [define('public.f', body)],
      [`SET search_path = private, public; ${define('f', SAFE)} ${make}${run}`],
    ],
  ],
  [
    'beside a newer applied one for other types',
    (body, make, run) => [
      [define('public.f', body), OTHER_TYPES],
      [make + run],
    ],
  ],
  [
    'for other types than a newer applied one',
    (body, make, run) => [
      [define('public.f', body, 'n int'), NEW],
      [make + run],
    ],
  ],
  [
    'of a procedure told apart by an OUT parameter',
    (body, make, run) => [
      [
        `CREATE PROCEDURE public.f(OUT a int) ${body}`,
        `CREATE PROCEDURE public.f() ${SAFE}`,
      ],
      [make + run],
    ],
  ],
  [
    'in another schema only',
    (body, make, run) => [[define('private.f', body)], [NEW + make + run]],
  ],
  [
    'in a schema an applied file renames',
    (body, make, run) => [
      [
        define('old.f', body),
        NEW,
        'ALTER SCHEMA public RENAME TO z; ALTER SCHEMA old RENAME TO public;',
      ],
      [make + run],
    ],
  ],
  [
    'moved to the schema',
    (body, make, run) => [
      [
        define('private.f', body),
        'ALTER FUNCTION private.f() SET SCHEMA public;',
      ],
      [make + run],
    ],
  ],
  [
    'moved and wrapped',
    (body, make, run) => [
      [
        define('public.f', body),
        `ALTER FUNCTION public.f() SET SCHEMA private; ${define('public.f', calls('private.f'))}`,
      ],
      [make + run],
    ],
  ],
  [
    'replaced in a pending DO block',
    (body, make, run) => [
      [define('public.f', body)],
      [`DO $q$ BEGIN IF false THEN ${NEW} END IF; END $q$; ${make}${run}`],
    ],
  ],
  [
    'made in a pending DO block',
    (body, make, run) => [
      [NEW],
      [`DO $q$ BEGIN ${define('public.f', body)} END $q$; ${make}${run}`],
    ],
  ],
  [
    'under a name a pending file gives it',
    (body, make, run) => [
      [NEW, define('public.k', body)],
      [RENAMES + make + run],
    ],
    true,
  ],
  [
    'under a name an applied file gave it',
    (body, make, run) => [
      [NEW, define('public.k', body), RENAMES],
      [make + run],
    ],
    true,
  ],
  [
    'under a name an applied file gave it, then replaced for other types',
    (body, make, run) => [
      [define('public.k', body), RENAMES.split('; ')[1], OTHER_TYPES],
      [make + run],
    ],
    true,
  ],
  [
    'made by an applied DO block',
    (body, make, run) => [
      [`DO $q$ BEGIN EXECUTE '${define('public.f', body)}'; END $q$;`, NEW],
      [make + run],
    ],
    true,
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
  if (refusals.length > 0) return 'refused';
  return notices.length > 0 ? 'notice' : 'passed';
}

// A pg_cron command is a notice wherever a call refuses.
const stopped = (route) => (route.includes('pg_cron') ? 'notice' : 'refused');

for (const [order, files, unread] of ORDERS)
  for (const [route, before, make, run] of ROUTES) {
    const check = (body) => {
      const [applied, pending] = files(body, make, run);
      return verdict([...before, ...applied], pending);
    };
    test(`a routine ${order}, run by ${route}`, () => {
      // A DELETE stored beside another pending file refuses in any case.
      const expected = order === EARLIER ? 'refused' : stopped(route);
      assert.equal(check(LOOP), expected);
      assert.equal(check(WIPE), expected);
      assert.equal(check(SAFE), unread ? stopped(route) : 'passed');
    });
  }

test('a loop in a pg_cron command is a notice', () => {
  const command = cron(
    'DO $o$ DECLARE r record; BEGIN FOR r IN SELECT id FROM public.users LOOP DELETE FROM public.users WHERE id = r.id; END LOOP; END $o$'
  );
  assert.equal(verdict([], [command]), 'notice');
});
