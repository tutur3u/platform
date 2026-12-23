// The production migration guard says how to rewrite text it refuses for the
// way it is written, and admits the text rewritten that way.
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyMigrationSql,
  SqlScanError,
} from './production-migration-sql-classify.mjs';

const E_ACUTE = String.fromCodePoint(0xe9);
const AS_ESCAPE = String.raw`such as E'\u00e9'`;
for (const [sql, hint, rewrites] of [
  [
    String.raw`SELECT 'a_b' LIKE 'a\_b' ESCAPE '\';`,
    String.raw`E'\\' or chr(92), or use another escape character, such as LIKE 'a!_b' ESCAPE '!'`,
    [
      String.raw`SELECT 'a_b' LIKE 'a\_b' ESCAPE E'\\';`,
      String.raw`SELECT 'a_b' LIKE 'a\_b' ESCAPE chr(92);`,
      "SELECT 'a_b' LIKE 'a!_b' ESCAPE '!';",
    ],
  ],
  [`SELECT 'caf${E_ACUTE};';`, AS_ESCAPE, [String.raw`SELECT E'caf\u00e9;';`]],
  [
    `SELECT 1; -- caf${E_ACUTE}: note`,
    'in a comment put a space after it',
    [`SELECT 1; -- caf${E_ACUTE} : note`],
  ],
  [
    "SELECT U&'caf!00e9' UESCAPE '!';",
    `remove UESCAPE and write the character in a string as an escape, ${AS_ESCAPE}`,
    [String.raw`SELECT E'caf\u00e9';`],
  ],
  [
    `SELECT '${String.fromCodePoint(0x1070)}';`,
    AS_ESCAPE,
    [String.raw`SELECT E'\u1070';`],
  ],
  [
    `SELECT 1; -- ${String.fromCodePoint(0x1070)} note`,
    'in a comment leave it out',
    ['SELECT 1; -- note'],
  ],
  [
    `SELECT 1 AS ${E_ACUTE}a;`,
    'use only ASCII characters in it',
    ['SELECT 1 AS ea;'],
  ],
]) {
  test(`suggests an admitted rewrite: ${sql}`, () => {
    assert.throws(
      () => classifyMigrationSql(sql),
      (error) => error instanceof SqlScanError && error.message.includes(hint)
    );
    for (const rewrite of rewrites)
      assert.deepEqual(classifyMigrationSql(rewrite), []);
  });
}
