// Rules of the migration SQL classifier (production-migration-sql-classify.mjs)
// that read several pending migration files together: what one file does
// that can change which rows a DELETE in another deletes.
import { SAFE_SETTINGS } from './production-migration-sql-policy.mjs';
import { exact, SEQUENCE_NAME } from './production-migration-sql-rules.mjs';

// Every identifier in parse tree `tree`, added to `found`: names of
// relations, columns, routines, types, operators and other objects.
export function identifiers(tree, found = []) {
  JSON.stringify(tree, (key, value) => {
    if (key === 'String') found.push(value?.sval);
    if (typeof value?.relname === 'string') found.push(value.relname);
    return value;
  });
  return found;
}

// True when setting `name` (lowercased) to `value` (see settingFinding) can
// change how a later DELETE condition reads constants, operators and types.
// PostgreSQL searches pg_catalog first, and pg_temp before it for types,
// unless a search_path names them, and an unqualified CREATE lands in the
// first schema it lists that exists. A harmless search_path lists only
// plain lowercase names (a quoted one keeps its case and may hold commas or
// spaces), pg_temp only last after public or pg_catalog, and pg_catalog
// only first in a routine's own SET clause (`clause`). A setting name the
// guard cannot read refuses on its own.
export function reshapingSetting(name, value, clause = false) {
  if (name !== 'search_path')
    return !SAFE_SETTINGS.has(name) && !/^enable_/u.test(name);
  if (value === null) return false;
  if (value === undefined) return true;
  const schemas = value.split(',').map((part) => part.trim());
  const catalog = schemas.indexOf('pg_catalog');
  const temp = schemas.indexOf('pg_temp');
  const plain = schemas.every(
    (schema) =>
      /^(?:[a-z_][a-z0-9_]*|\$user)?$/u.test(schema) &&
      (!schema.startsWith('pg_') || ['pg_catalog', 'pg_temp'].includes(schema))
  );
  const before = schemas.slice(0, Math.max(temp, 0));
  return (
    !plain ||
    catalog > 0 ||
    (catalog === 0 && !clause) ||
    (temp !== -1 &&
      (temp !== schemas.length - 1 ||
        !before.some((schema) => ['pg_catalog', 'public'].includes(schema))))
  );
}

// The schema and name of routine name list `list`.
const routineName = (list) => {
  const [name, schema] = exact(list).reverse();
  return { name, schema };
};

// True when statement `body` of kind `type` can change how a later DELETE
// condition reads its table without naming it: an extension adds functions,
// operators, casts and settings; a renamed enum label changes what stored
// values equal; a changed composite type changes stored values and typed
// columns; a text search configuration or dictionary decides `@@`; and a
// built-in routine, which an unqualified ALTER FUNCTION may name, backs
// built-in operators. In a routine body (`deferred`), whose SET clause may
// list pg_catalog first, an unqualified CREATE FUNCTION may land there.
export function reshapingStatement(type, body, deferred = false) {
  if (type === 'CreateFunctionStmt') {
    const { schema } = routineName(body.funcname);
    return schema === 'pg_catalog' || (deferred && schema === undefined);
  }
  if (type === 'AlterFunctionStmt') {
    const { schema } = routineName(body.func?.objname);
    return schema === undefined || schema === 'pg_catalog';
  }
  return (
    type === 'CreateExtensionStmt' ||
    type === 'AlterTSConfigurationStmt' ||
    type === 'AlterTSDictionaryStmt' ||
    (type === 'AlterTableStmt' && body.objtype === 'OBJECT_TYPE') ||
    (type === 'AlterEnumStmt' && body.oldVal !== undefined) ||
    (type === 'RenameStmt' && body.renameType === 'OBJECT_ATTRIBUTE')
  );
}

// True when RangeVar `range`, used other than by a plain read (`read`), can
// change how built-in names read: a temporary relation, whose row type
// PostgreSQL finds before pg_catalog's types, or a system catalog.
export const temporary = (range, read) =>
  range?.relpersistence === 't' ||
  /^pg_temp/iu.test(range?.schemaname ?? '') ||
  (!read && range?.schemaname?.toLowerCase() === 'pg_catalog');

const CASCADING_DELETE =
  'delete-cascade (DELETE where a cascading foreign key is added to a table)';

// Findings that the statements of several migration files make together,
// as lists for each of `inspections` (see inspectMigrationSql), in the order
// they apply. A foreign key added in one file turns a DELETE in any of them
// into deletes of other tables; a routine renamed to a table's name turns
// that name in its body from the table into a qualifier of its parameters.
// A view or renamed relation can turn a DELETE from it into one of every row
// of a table, and a relation made by a pending migration holds rows the
// guard cannot see, such as none, which a DELETE condition can test.
//
// What another pending file does can decide a DELETE in ways no name in
// the DELETE shows: rows, sequences, settings, comments, types, collations
// and large objects it writes, and routines and inheritance it changes. A
// DELETE that runs after another pending file, or in a routine body that
// may run after any of them, must therefore be plain (see plainDelete),
// from a table no other such file names, with no field it selects named
// like a routine one changes, and after no file that changes how its
// constants and operators read (see reshapes in the classifier).
export function jointFindings(inspections) {
  const all = (field) => new Set(inspections.flatMap((item) => item[field]));
  const cascades = inspections.some(({ cascades }) => cascades.length > 0);
  const renamed = all('renames');
  const views = all('views');
  const created = all('relations');
  const routines = new Set([...renamed, ...all('routines')]);
  const lower = (list) => list.map((name) => name?.toLowerCase());
  return inspections.map(({ deletes }, i) => {
    const found = [];
    const add = (kind, line) => found.push({ kind, line });
    for (const item of deletes) {
      const { line, table, relation, unseen, calls, deferred } = item;
      if (cascades) add(CASCADING_DELETE, line);
      if (renamed.has(table))
        add('delete-all (routine renamed to the table)', line);
      if (views.has(relation))
        add(
          'delete-all (DELETE through a view a pending migration makes)',
          line
        );
      if (calls.some((name) => routines.has(name)))
        add(
          'delete-all (DELETE filtered by a routine a pending migration makes)',
          line
        );
      if (unseen.some((name) => created.has(name) || SEQUENCE_NAME.test(name)))
        add(
          'delete-all (DELETE filtered by a relation a pending migration makes)',
          line
        );
      const others = inspections.filter((_, j) => j < i || (deferred && j > i));
      if (others.length === 0) continue;
      const theirs = (fields) =>
        new Set(others.flatMap((other) => fields.flatMap((f) => other[f])));
      const names = new Set(lower([...theirs(['names'])]));
      const changed = theirs(['routines', 'renames']);
      if (!item.plain)
        add(
          'delete-all (DELETE beside other pending migrations reads more than its columns and constants)',
          line
        );
      else if (names.has(relation?.toLowerCase()))
        add(
          'delete-all (DELETE from a relation another pending migration names)',
          line
        );
      else if (item.attributes.some((name) => changed.has(name)))
        add(
          'delete-all (DELETE filtered by a routine a pending migration makes)',
          line
        );
      else if (
        others.some(
          (other) =>
            other.reshapes.length > 0 ||
            other.names.some((name) => /^pg_temp/iu.test(name ?? ''))
        )
      )
        add(
          'delete-all (DELETE after a pending migration changes how its constants and operators read)',
          line
        );
    }
    return found;
  });
}
