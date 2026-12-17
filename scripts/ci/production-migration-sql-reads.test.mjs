// What the statement holding a DELETE reads, beside what pending migrations
// make: relations and routines it reaches by any route, tables whose
// policies, triggers or columns change, catalog lookups, and statements of
// its file that change how its constants read.
import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyMigrationSql } from './production-migration-sql-classify.mjs';

const E = 'CREATE TABLE public.e (u int);';
// Every row of public.users that public.e, which may be empty, lacks.
const WIPE =
  'DELETE FROM public.users WHERE id IN (SELECT u.id FROM public.users u WHERE NOT EXISTS (SELECT 1 FROM public.e WHERE e.u = u.id))';
const RELATION = 'relation a pending migration makes';
const ROUTINE = 'routine a pending migration makes';
const CHANGED = 'policies, triggers or columns a pending migration changes';
const LOOKUP = 'system catalog or looks objects up';
const ADDED = 'column a pending migration adds';
const RESHAPED = 'changes how its constants and operators read';

const refuses = (sql, what) => {
  const kinds = classifyMigrationSql(sql).map(({ kind }) => kind);
  assert.ok(
    kinds.some((kind) => kind.includes(what)),
    kinds.join(' | ') || 'admitted'
  );
};

for (const [what, sql] of [
  // Calls of a routine the file makes, in a condition, FROM list or array.
  [
    ROUTINE,
    `${E}\nCREATE FUNCTION public.is_victim(int) RETURNS boolean LANGUAGE sql AS $$ SELECT NOT EXISTS (SELECT 1 FROM public.e WHERE e.u = $1) $$;\nDELETE FROM public.users WHERE public.is_victim(id);`,
  ],
  [
    ROUTINE,
    `${E}\nCREATE FUNCTION public.victims() RETURNS SETOF int LANGUAGE sql AS $$ SELECT id FROM public.users EXCEPT SELECT u FROM public.e $$;\nDELETE FROM public.users USING public.victims() AS s(id) WHERE users.id = s.id;`,
  ],
  [
    ROUTINE,
    `${E}\nCREATE FUNCTION public.victim_ids() RETURNS int[] LANGUAGE sql AS $$ SELECT ARRAY(SELECT id FROM public.users EXCEPT SELECT u FROM public.e) $$;\nDELETE FROM public.users WHERE id = ANY (public.victim_ids());`,
  ],
  // The target of a write whose RETURNING list another CTE reads.
  [
    RELATION,
    'CREATE TABLE public.e (u int PRIMARY KEY);\nWITH w AS (INSERT INTO public.e (u) SELECT id FROM public.users ON CONFLICT DO NOTHING RETURNING u) DELETE FROM public.users USING w WHERE users.id = w.u;',
  ],
  [
    RELATION,
    `${E}\nWITH w AS (UPDATE public.e SET u = u RETURNING u) DELETE FROM public.users WHERE id NOT IN (SELECT u FROM w);`,
  ],
  // A CTE named like a relation the file makes, which it reads.
  [
    RELATION,
    `${E}\nWITH e AS (SELECT id FROM public.users EXCEPT SELECT u FROM e) DELETE FROM public.users USING e WHERE users.id = e.id;`,
  ],
  [
    RELATION,
    `${E}\nWITH d AS (DELETE FROM public.users USING (SELECT id FROM public.users EXCEPT SELECT u FROM e) s WHERE users.id = s.id RETURNING 1), e AS (SELECT 1) SELECT 1;`,
  ],
  // The DELETE's table name, made in another schema.
  [
    RELATION,
    'CREATE TABLE private.users (id int);\nDELETE FROM public.users WHERE id IN (SELECT u.id FROM public.users u WHERE NOT EXISTS (SELECT 1 FROM private.users p WHERE p.id = u.id));',
  ],
  // Other CTEs of a statement a DO block runs.
  [
    RELATION,
    `${E}\nDO $$ DECLARE n int; BEGIN WITH users AS (SELECT id FROM public.users EXCEPT SELECT u FROM public.e), d AS (DELETE FROM public.users u USING users s WHERE u.id = s.id RETURNING 1) SELECT count(*) INTO n FROM d; END $$;`,
  ],
  [
    RESHAPED,
    `${E}\nDO $$ DECLARE z text; BEGIN WITH s AS MATERIALIZED (SELECT set_config('DateStyle', 'SQL, DMY', true) AS z WHERE NOT EXISTS (SELECT 1 FROM public.e)), d AS (DELETE FROM public.users WHERE created_at::text NOT LIKE '20%') SELECT s.z INTO z FROM s; END $$;`,
  ],
  [
    ROUTINE,
    "CREATE FUNCTION public.wipe(public.users) RETURNS boolean LANGUAGE sql AS $$ SELECT true $$;\nDO $$ DECLARE n int; BEGIN EXECUTE 'WITH users AS (SELECT u.id FROM public.users u WHERE u.wipe), d AS (DELETE FROM public.users u WHERE u.id IN (SELECT id FROM users) RETURNING 1) SELECT count(*) FROM d'; END $$;",
  ],
  // A stored DELETE that a call of any case, CALL, EXECUTE, a trigger
  // fired by a write, a field selection or another routine runs at once.
  [
    RELATION,
    `${E}\nCREATE FUNCTION public."Prune"() RETURNS void LANGUAGE sql AS $$ ${WIPE} $$;\nSELECT public."Prune"();`,
  ],
  [
    RELATION,
    `${E}\nCREATE PROCEDURE public."Prune"() LANGUAGE sql AS $$ ${WIPE} $$;\nCALL public."Prune"();`,
  ],
  [
    RELATION,
    `${E}\nCREATE FUNCTION public."Prune"() RETURNS void LANGUAGE sql AS $$ ${WIPE} $$;\nDO $$ BEGIN EXECUTE 'SELECT public."Prune"()'; END $$;`,
  ],
  [RELATION, `${E}\nPREPARE wipe AS ${WIPE};\nEXECUTE wipe;`],
  [
    RELATION,
    `${E}\nCREATE FUNCTION public.prune() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN ${WIPE}; RETURN NULL; END $$;\nCREATE TRIGGER tr AFTER INSERT ON public.e FOR EACH STATEMENT EXECUTE FUNCTION public.prune();\nINSERT INTO public.e SELECT 1 WHERE false;`,
  ],
  [
    RELATION,
    `${E}\nCREATE FUNCTION public.prune() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN ${WIPE}; RETURN NULL; END $$;\nCREATE FUNCTION public.a() RETURNS void LANGUAGE sql AS $$ INSERT INTO public.log SELECT 1 WHERE false $$;\nSELECT public.a();`,
  ],
  [
    RELATION,
    `${E}\nCREATE FUNCTION public.prune(pg_catalog.pg_class) RETURNS void LANGUAGE sql AS $$ ${WIPE} $$;\nSELECT c.prune FROM pg_catalog.pg_class c LIMIT 1;`,
  ],
  [
    RELATION,
    `${E}\nCREATE FUNCTION public.b() RETURNS void LANGUAGE sql AS $$ ${WIPE} $$;\nCREATE FUNCTION public.a() RETURNS void LANGUAGE sql AS $$ SELECT public.b() $$;\nSELECT public.a();`,
  ],
  [
    RELATION,
    `${E}\nCREATE FUNCTION public.b(pg_catalog.pg_class) RETURNS void LANGUAGE sql AS $$ ${WIPE} $$;\nCREATE FUNCTION public.a() RETURNS void LANGUAGE sql BEGIN ATOMIC SELECT c.b FROM pg_catalog.pg_class c LIMIT 1; END;\nSELECT public.a();`,
  ],
  // Relations looked up by name or OID, and catalogs.
  [
    LOOKUP,
    `${E}\nDELETE FROM public.users USING (SELECT id FROM public.users EXCEPT SELECT x.u FROM XMLTABLE('/e/row' PASSING table_to_xml('public.e'::regclass, true, false, '') COLUMNS u int PATH 'u') x) s WHERE users.id = s.id;`,
  ],
  [
    LOOKUP,
    `${E}\nDELETE FROM public.users WHERE CASE WHEN pg_relation_size(('public.' || 'e')::regclass) = 0 THEN true ELSE id = 1 END;`,
  ],
  [
    RELATION,
    "CREATE SEQUENCE public.counter;\nDELETE FROM public.users WHERE CASE WHEN currval('public.counter') IS NULL THEN true ELSE id = 1 END;",
  ],
  // Policies (beside a role change), triggers and defaults the file adds.
  [
    CHANGED,
    `${E}\nCREATE ROLE r;\nCREATE POLICY p ON public.orders FOR SELECT TO r USING (EXISTS (SELECT 1 FROM public.e));\nSET LOCAL ROLE r;\nDELETE FROM public.users WHERE id NOT IN (SELECT o.user_id FROM public.orders o);`,
  ],
  [
    CHANGED,
    `${E}\nCREATE FUNCTION public.tr_fn() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.matched_id := NEW.candidate_id; RETURN NEW; END $$;\nCREATE TRIGGER tr BEFORE INSERT ON public.trig_log FOR EACH ROW EXECUTE FUNCTION public.tr_fn();\nWITH w AS (INSERT INTO public.trig_log (candidate_id) SELECT id FROM public.users RETURNING matched_id) DELETE FROM public.users USING w WHERE users.id = w.matched_id;`,
  ],
  [
    CHANGED,
    'ALTER TABLE public.default_log ALTER COLUMN is_empty SET DEFAULT true;\nWITH w AS (INSERT INTO public.default_log (user_id) SELECT id FROM public.users RETURNING user_id, is_empty) DELETE FROM public.users USING w WHERE users.id = w.user_id AND w.is_empty;',
  ],
  [
    CHANGED,
    'ALTER TABLE public.orders ADD COLUMN gone boolean;\nDELETE FROM public.users WHERE id NOT IN (SELECT o.user_id FROM public.orders o WHERE o.gone IS NULL);',
  ],
  [
    ADDED,
    'ALTER TABLE public.users ADD COLUMN z int;\nDELETE FROM public.users USING (SELECT id FROM public.users WHERE z IS NULL) s WHERE users.id = s.id;',
  ],
  // Settings and temporary objects before the DELETE in its file.
  [
    RESHAPED,
    `${E}\nSELECT set_config('DateStyle', 'SQL, DMY', false) WHERE NOT EXISTS (SELECT 1 FROM public.e);\nDELETE FROM public.users WHERE created_at::text NOT LIKE '20%';`,
  ],
  [
    RESHAPED,
    "DO $$ BEGIN PERFORM set_config('DateStyle', 'SQL, DMY', true); DELETE FROM public.users WHERE created_at::text NOT LIKE '20%'; END $$;",
  ],
  [
    RESHAPED,
    "CREATE COLLATION pg_temp.always_eq (provider = icu, locale = 'und', deterministic = false);\nCREATE DOMAIN pg_temp.text AS pg_catalog.text COLLATE pg_temp.always_eq;\nDELETE FROM public.users WHERE id::text = '';",
  ],
])
  test(`a DELETE reached by what a pending migration makes refuses: ${sql}`, () => {
    refuses(sql, what);
  });

for (const sql of [
  // Stored and never run, or gated rather than filtered by a lookup.
  `${E}\nCREATE FUNCTION public.b() RETURNS void LANGUAGE sql AS $$ ${WIPE} $$;`,
  "DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'x') THEN DELETE FROM public.t a USING public.t b WHERE a.ctid < b.ctid AND a.k = b.k; END IF; END $$;",
  // CTEs, and writes whose rows no other part of the statement reads.
  `${E}\nWITH r AS (SELECT id FROM public.users WHERE id > 5) DELETE FROM public.users USING r WHERE users.id = r.id;`,
  `${E}\nWITH d AS (DELETE FROM public.users WHERE id = 1 RETURNING id) INSERT INTO public.e (u) SELECT id FROM d;`,
  // A routine whose writes fire no trigger the file makes.
  `${E}\nCREATE FUNCTION public.purge() RETURNS void LANGUAGE sql AS $$ ${WIPE} $$;\nCREATE FUNCTION public.tr() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;`,
  // A field selection in a routine body nothing calls.
  `${E}\nCREATE FUNCTION public.b(public.users) RETURNS boolean LANGUAGE sql AS $$ ${WIPE}; SELECT true $$;\nCREATE FUNCTION public.a() RETURNS SETOF int LANGUAGE sql BEGIN ATOMIC SELECT u.id FROM public.users u WHERE u.b; END;`,
  // Policies without a role change, and changes to the DELETE's own table.
  'ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;\nCREATE POLICY p ON public.orders FOR SELECT USING (false);\nDELETE FROM public.users WHERE id NOT IN (SELECT o.user_id FROM public.orders o);',
  'CREATE TRIGGER keep BEFORE DELETE ON public.users FOR EACH ROW EXECUTE FUNCTION public.keep();\nDELETE FROM public.users u USING public.users v WHERE u.k = v.k AND u.id < v.id;',
  'ALTER TABLE public.users ADD COLUMN z int;\nDELETE FROM public.users WHERE id = 1;',
])
  test(`a DELETE that nothing pending reaches admits: ${sql}`, () => {
    assert.deepEqual(classifyMigrationSql(sql), []);
  });
