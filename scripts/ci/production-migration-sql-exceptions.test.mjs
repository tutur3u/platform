// Reviewed exceptions to what the production migration guard refuses.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { earlierRoutines } from './production-migration-sql-callees.mjs';
import {
  REVIEWED_EXCEPTIONS,
  TRUSTED_ROUTINES,
} from './production-migration-sql-exceptions.mjs';
import {
  classifyPending,
  MIGRATIONS_DIR,
} from './production-migration-sql-guard.mjs';

const at = (i) => `${MIGRATIONS_DIR}/2027010100000${i}_f.sql`;
// The guard's result for pending files `sql`, in order, after `applied`.
function classify(sql, exceptions = [], applied = []) {
  const files = new Map(sql.map((text, i) => [at(i), text]));
  return classifyPending(
    [...files.keys()].map((path) => ({ status: 'A', mode: '100644', path })),
    (path) => files.get(path),
    earlierRoutines(() =>
      applied.map((source, i) => ({
        path: `${MIGRATIONS_DIR}/2026010100000${i}_a.sql`,
        source,
      }))
    ),
    exceptions
  );
}
// The entry the guard prints for the last of pending files `sql`.
function entryFor(sql, applied = []) {
  const { path, ...rest } = classify(sql, [], applied).reviewable.at(-1);
  assert.equal(path, at(sql.length - 1));
  return { path, ...rest, reason: 'read' };
}
const sha256 = (text) => createHash('sha256').update(text).digest('hex');

const DROP = 'DROP TABLE public.b;\n-- é';

test('an exception admits the refusals it lists and prints them', () => {
  const first = 'DROP TABLE public.a;';
  const entry = entryFor([first, DROP]);
  assert.deepEqual(entry, {
    path: at(1),
    sha256: sha256(DROP),
    context: sha256(`${at(0)} ${sha256(first)}\n`),
    refusals: [`${at(1)}:1: drop-table`],
    reason: 'read',
  });
  const result = classify([first, DROP], [entry]);
  assert.deepEqual(result.refusals, [`${at(0)}:1: drop-table`]);
  assert.deepEqual(result.notices, [`${at(1)}:1: drop-table; admitted: read`]);
  assert.deepEqual(
    result.reviewable.map(({ path }) => path),
    [at(0)]
  );
});

for (const [name, change, text = DROP] of [
  ['another path', { path: at(1) }],
  ['an edited file', {}, `${DROP} `],
  ['a refusal it does not list', { refusals: [] }],
  ['a refusal on another line', { refusals: [`${at(0)}:2: drop-table`] }],
])
  test(`an exception does not admit ${name}`, () => {
    const { refusals, notices } = classify(
      [text],
      [{ ...entryFor([DROP]), ...change }]
    );
    assert.deepEqual(refusals, [`${at(0)}:1: drop-table`]);
    assert.deepEqual(notices, []);
  });

test('the entry printed for a file holds the refusals it already admits', () => {
  const sql = ['DROP TABLE public.a; TRUNCATE public.b;'];
  const entry = entryFor(sql);
  assert.equal(entry.refusals.length, 2);
  const partly = { ...entry, refusals: entry.refusals.slice(1) };
  assert.deepEqual(
    classify(sql, [partly]).reviewable.map(({ refusals }) => refusals),
    [entry.refusals]
  );
});

test('an exception does not admit a file the guard cannot read', () => {
  const text = 'DROP TABL public.b;';
  const { refusals, reviewable } = classify(
    [text],
    [{ ...entryFor([DROP]), sha256: sha256(text) }]
  );
  assert.equal(refusals.length, 1);
  assert.deepEqual(reviewable, []);
});

const key = (table) =>
  `ADD CONSTRAINT c FOREIGN KEY (p) REFERENCES public.${table}(id) ON DELETE CASCADE;`;
const define = (body) =>
  `CREATE OR REPLACE FUNCTION public.f() RETURNS void LANGUAGE sql AS $$ ${body} $$;`;
const PURGE = define('DELETE FROM public.parent WHERE id = 5');
const CALL = 'SELECT public.f();';
// What the reviewer read: `text` after the applied files and one pending one.
const SET = 'COMMENT ON TABLE public.t IS NULL;';

for (const [name, text, change, applied = [PURGE]] of [
  [
    'a cascade, which extends a DELETE of the file',
    `DELETE FROM public.parent WHERE id = 5; ALTER TABLE public.child ${key('parent')}`,
    `ALTER TABLE public.orders ${key('line')}`,
  ],
  [
    'a cascade, which extends a DELETE of a routine it runs',
    CALL,
    `ALTER TABLE public.users ${key('parent')}`,
  ],
  [
    'a partition, which a DELETE of a routine it runs reaches',
    CALL,
    'ALTER TABLE public.parent ATTACH PARTITION public.users FOR VALUES IN (1);',
  ],
  [
    'a cascade, which extends a TRUNCATE',
    'TRUNCATE public.parent CASCADE;',
    `ALTER TABLE public.users ${key('parent')}`,
  ],
  [
    'a new definition of a routine it runs',
    CALL,
    define('DELETE FROM public.parent WHERE id > 5'),
  ],
])
  test(`an exception is void after another migration adds ${name}`, () => {
    const entry = entryFor([SET, text], applied);
    const check = (sql, before = applied) =>
      classify(sql, [entry], before).refusals.filter((item) =>
        item.startsWith(entry.path)
      );
    assert.deepEqual(check([SET, text]), []);
    assert.ok(check([change, text]).length > 0, 'pending');
    assert.ok(check([`${SET} ${change}`, text]).length > 0, 'pending, edited');
    assert.ok(check([SET, text], [...applied, change]).length > 0, 'applied');
  });

test('an exception holds once the pending files it was reviewed with apply', () => {
  const entry = entryFor([SET, DROP]);
  const run = (applied) =>
    classifyPending(
      [{ status: 'A', mode: '100644', path: entry.path }],
      () => DROP,
      earlierRoutines(() => applied),
      [entry]
    ).refusals;
  assert.deepEqual(run([{ path: at(0), source: SET }]), []);
  assert.equal(run([]).length, 1);
});

for (const [name, text, later] of [
  [
    'fires a rule it stores',
    'CREATE TABLE public.q (id uuid); CREATE RULE r AS ON INSERT TO public.q DO ALSO DELETE FROM public.items WHERE id = NEW.id;',
    'INSERT INTO public.q SELECT id FROM public.items;',
  ],
  [
    'fires a default it stores',
    'ALTER TABLE public.log ALTER COLUMN q SET DEFAULT public.f();',
    'INSERT INTO public.log DEFAULT VALUES;',
  ],
  [
    'reads a view it makes',
    'CREATE VIEW public.v AS SELECT public.f();',
    'SELECT * FROM public.v;',
  ],
  [
    'executes a statement it prepares',
    "PREPARE p(uuid[]) AS DELETE FROM public.users WHERE id = ANY($1); EXECUTE p('{}');",
    'EXECUTE p(ARRAY(SELECT id FROM public.users));',
  ],
  [
    'gives a routine it runs another definition',
    'ALTER FUNCTION public.g() RENAME TO f; SELECT public.f();',
    'ALTER FUNCTION public.h() RENAME TO f;',
  ],
])
  test(`an exception is void beside a later file that ${name}`, () => {
    const entry = entryFor([text], [PURGE]);
    assert.deepEqual(classify([text], [entry], [PURGE]).refusals, []);
    const { refusals, notices } = classify([text, later], [entry], [PURGE]);
    const own = refusals.filter((item) => item.startsWith(entry.path));
    assert.ok(own.length >= entry.refusals.length, refusals.join('\n'));
    assert.ok(!notices.join().includes('admitted'));
  });

test('an exception admits a file that runs a routine it defines', () => {
  const sql = [`${define('TRUNCATE public.a')} ${CALL}`];
  assert.deepEqual(classify(sql, [entryFor(sql)]).refusals, []);
});

test('an exception for one file leaves the refusals of the others it causes', () => {
  const files = [
    define('TRUNCATE public.a'),
    'DO $$ BEGIN PERFORM public.f(); END $$; DELETE FROM public.b WHERE id = 1;',
  ];
  const [first] = classify(files).reviewable;
  const entry = { ...first, reason: 'read' };
  assert.equal(entry.path, at(0));
  const { refusals } = classify(files, [entry]);
  assert.ok(!refusals.join().includes(at(0)));
  assert.ok(
    refusals.includes(
      `${at(1)}:1: runs public.f, which pending 20270101000000_f.sql defines with: truncate`
    ),
    refusals.join('\n')
  );
});

test('exceptions name an exact file or definition and a reason', () => {
  for (const entry of REVIEWED_EXCEPTIONS) {
    assert.deepEqual(Object.keys(entry), [
      'path',
      'sha256',
      'context',
      'refusals',
      'reason',
    ]);
    assert.ok(entry.path.startsWith(`${MIGRATIONS_DIR}/`) && entry.reason);
    assert.ok(entry.refusals.length > 0);
  }
  for (const { sha256 } of [...REVIEWED_EXCEPTIONS, ...TRUSTED_ROUTINES])
    assert.match(sha256, /^[0-9a-f]{64}$/u);
});

test('the applied audit routines may run until one is redefined', () => {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const sources = readdirSync(`${root}${MIGRATIONS_DIR}`)
    .filter((name) => name.endsWith('.sql'))
    .map((name) => readFileSync(`${root}${MIGRATIONS_DIR}/${name}`, 'utf8'))
    .filter((source) =>
      /audit"?\."?(?:enable|disable)_tracking/iu.test(source)
    );
  for (const name of ['enable', 'disable']) {
    const run = `SELECT audit.${name}_tracking('public.t'::regclass);`;
    assert.deepEqual(classify([run], [], sources).refusals, []);
    const changed = `CREATE FUNCTION audit.${name}_tracking(regclass) RETURNS void LANGUAGE sql AS $$ TRUNCATE public.t $$;`;
    assert.equal(classify([run], [], [...sources, changed]).refusals.length, 1);
  }
});

test('a trigger routine that a trigger in place may run is a notice', () => {
  const body =
    'RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN DELETE FROM public.sessions WHERE user_id = NEW.id; RETURN NEW; END $$;';
  const make = `CREATE OR REPLACE FUNCTION public.f() ${body}`;
  const { refusals, notices } = classify([
    `${make}\nUPDATE public.users SET x = 1 WHERE id > 0;`,
  ]);
  assert.deepEqual(refusals, []);
  assert.deepEqual(notices, [
    `${at(0)}:1: defines a trigger routine, which a trigger in place may run: runs f, which pending 20270101000000_f.sql defines with: a DELETE`,
  ]);
  assert.deepEqual(classify([make]).notices, []);
  // A pending trigger that runs it has a notice of its own.
  const trigger =
    'CREATE TRIGGER t AFTER INSERT ON public.log EXECUTE FUNCTION public.f();';
  const made = classify([
    `${make} ${trigger} UPDATE public.users SET x = 1 WHERE id > 0;`,
  ]).notices;
  assert.equal(made.length, 1);
  assert.match(made[0], /makes a trigger on public\.log/u);
});
