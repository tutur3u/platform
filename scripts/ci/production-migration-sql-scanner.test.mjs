// How the production migration guard reads PL/pgSQL text the parser leaves
// out: words PostgreSQL's lexer reads as code, and declarations checked
// against the parse.
import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyMigrationSql } from './production-migration-sql-classify.mjs';
import {
  codeWordCount,
  plDeclarations,
} from './production-migration-sql-text.mjs';

const findings = (sql) => {
  try {
    return classifyMigrationSql(sql).map((finding) => finding.kind);
  } catch (error) {
    return [error.message];
  }
};

test('a parameter or number before a dollar quote leaves the quote whole', () => {
  for (const [text, count] of [
    ['$1a$$ begin $$ x', 1],
    ['$1_$$ begin', 1],
    ['$1begin', 1],
    ['0x1F$a$ begin $a$', 0],
    ['1e2$a$ begin $a$', 0],
    ['1.0$a$ begin $a$', 0],
    ['.5$a$ begin $a$', 0],
    ['1_000$a$ begin $a$', 0],
    ['1.e5$a$ begin $a$', 0],
    ['1.5e-3$a$ begin $a$', 0],
    ['x$a$ begin', 1],
  ])
    assert.equal(codeWordCount(text, 'begin'), count, text);
});

for (const sql of [
  `CREATE FUNCTION pg_temp.wipe(int) RETURNS void LANGUAGE plpgsql AS $fn$
DECLARE c CURSOR FOR SELECT $1a$$, declare begin FROM (VALUES (1)) t(declare); /* $$ */ a int; "set" record := ROW(cron.schedule('* * * * *', 'DROP TABLE public.users')); BEGIN END $fn$;`,
  `CREATE FUNCTION pg_temp.wipe(int) RETURNS void LANGUAGE plpgsql AS $fn$
#variable_conflict use_variable
DECLARE
  x int := $1a$$;
  u record := ROW(1);
  users ALIAS FOR u;
  /* $$ */
BEGIN
  DELETE FROM public.users WHERE users.id = 1;
END $fn$;`,
  `CREATE FUNCTION pg_temp.wipe(int) RETURNS void LANGUAGE sql AS $fn$
SELECT $1a$$;
CREATE VIEW pg_temp."Áၾ" AS SELECT true AS ok FROM public.users;
$fn$;`,
]) {
  test(`a parameter before a dollar quote hides nothing: ${sql.slice(0, 80)}`, () => {
    const found = findings(sql);
    assert.ok(found.length > 0, sql);
    assert.ok(
      found.every((kind) =>
        /unreadable-body|delete-all|non-ASCII name/u.test(kind)
      ),
      found.join(' | ')
    );
  });
}

const block = (body = []) => ({ PLpgSQL_stmt_block: { lineno: 1, body } });
const func = (datums, body) => ({
  PLpgSQL_function: { datums, action: block(body) },
});

test('the value variable of a simple CASE matches no declaration', () => {
  const datums = [{ PLpgSQL_var: { refname: 'k', lineno: 1 } }];
  const body = 'DECLARE k int; a ALIAS FOR k; BEGIN END';
  assert.equal(
    plDeclarations(
      body,
      func(datums, [{ PLpgSQL_stmt_case: { lineno: 1, t_varno: 0 } }])
    ),
    'declaration'
  );
  assert.deepEqual(plDeclarations(body, func(datums, [])), {
    aliases: ['k', 'a'],
    records: [],
    targets: [['a', 'k']],
  });
});
