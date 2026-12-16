// Statement-level rules of the migration SQL classifier
// (production-migration-sql-classify.mjs) that read parse-tree nodes:
// SQL runner names, search paths, renames and DELETE conditions.
import {
  CRON_COMMAND,
  RUNNER_SCHEMAS,
  SCHEMA_SQL_RUNNERS,
  SQL_RUNNERS,
} from './production-migration-sql-policy.mjs';

// Identifiers as PostgreSQL folded them, and lowercased for matching names
// the guard refuses whatever their case.
const exact = (list) => (list ?? []).map((item) => item.String?.sval ?? '');
export const names = (list) => exact(list).map((name) => name.toLowerCase());

// A constant, also under a cast to pg_catalog.text. A cast to another type
// may change the string: varchar(n), char(n) and name truncate it, and an
// unqualified `text` can name a domain over one of them.
export const constant = (node) => {
  const cast = node?.TypeCast;
  if (!cast) return node?.A_Const;
  const type = cast.typeName;
  const plain =
    exact(type?.names).join('.') === 'pg_catalog.text' &&
    !type.typmods &&
    !type.arrayBounds;
  return plain ? cast.arg?.A_Const : undefined;
};
export const stringConst = (node) => constant(node)?.sval?.sval;

// A search_path that names a schema of SQL or job runners, or that the
// guard cannot read.
export function runnerPath(value) {
  if (value === undefined) return true;
  return value
    .split(',')
    .map((part) =>
      part
        .trim()
        .replace(/^"(.*)"$/su, '$1')
        .toLowerCase()
    )
    .some((schema) => RUNNER_SCHEMAS.has(schema));
}

export const isSqlRunner = (name, schema) =>
  SQL_RUNNERS.has(name) || SCHEMA_SQL_RUNNERS[schema]?.has(name) === true;

const ROUTINES = new Set([
  'OBJECT_AGGREGATE',
  'OBJECT_FUNCTION',
  'OBJECT_PROCEDURE',
  'OBJECT_ROUTINE',
]);

// True when a RENAME or SET SCHEMA moves a SQL or job runner away from the
// name the guard refuses, or moves an extension that installs functions.
export function movesRunner(body) {
  const kind = body.renameType ?? body.objectType;
  if (kind === 'OBJECT_EXTENSION') return true;
  if (kind === 'OBJECT_SCHEMA')
    return [body.subname, body.newname, body.object?.String?.sval].some(
      (schema) => RUNNER_SCHEMAS.has(schema?.toLowerCase())
    );
  if (!ROUTINES.has(kind)) return false;
  const routine =
    body.object?.ObjectWithArgs?.objname ?? body.object?.List?.items;
  const [name, schema] = names(routine).reverse();
  return (
    RUNNER_SCHEMAS.has(schema) ||
    isSqlRunner(name, schema) ||
    Object.hasOwn(CRON_COMMAND, name)
  );
}

// Column references of `node`, each with whether it lies outside subqueries.
function columns(node, outer = true, found = []) {
  if (Array.isArray(node)) for (const item of node) columns(item, outer, found);
  else if (node && typeof node === 'object')
    for (const [key, value] of Object.entries(node)) {
      if (key === 'ColumnRef')
        found.push({ fields: exact(value.fields), outer });
      else columns(value, outer && key !== 'subselect', found);
    }
  return found;
}

// FROM items whose range name PostgreSQL derives from their content.
const IMPLICIT_RANGES = new Set([
  'JsonTable',
  'RangeFunction',
  'RangeTableFunc',
  'RangeTableSample',
]);

// Names that ranges in `node` (FROM items and subqueries) bring into scope;
// `*` when one takes a name the guard does not read.
function rangeNames(node, found = new Set()) {
  if (Array.isArray(node)) for (const item of node) rangeNames(item, found);
  else if (node && typeof node === 'object')
    for (const [key, value] of Object.entries(node)) {
      if (IMPLICIT_RANGES.has(key)) found.add('*');
      if (key === 'RangeVar')
        found.add(value.alias?.aliasname ?? value.relname);
      else if (key === 'alias') found.add(value?.aliasname);
      rangeNames(value, found);
    }
  return found;
}

// True when every OR branch of a DELETE's condition reads a column of the
// table it deletes from, or the condition is the literal false. A branch
// that reads none keeps every row or none, and DELETE then empties the table
// as TRUNCATE does. Outside subqueries a column counts when qualified by
// the table's name, or unqualified when no USING list brings other columns
// into scope. Inside one it counts when qualified by the table's name and
// no range in the condition reuses that name. Names compare as PostgreSQL
// folded them. In a routine, `variables` holds the routine, parameter,
// variable and block names that can qualify a value instead of a column.
export function filtersRows(body, variables = new Set()) {
  const where = body.whereClause;
  if (where?.A_Const?.boolval && !where.A_Const.boolval.boolval) return true;
  if (!where) return false;
  const table = body.relation?.alias?.aliasname ?? body.relation?.relname;
  if (variables.has(table)) return false;
  const ranges = rangeNames(where);
  const shadowed = ranges.has(table) || ranges.has('*');
  const using = (body.usingClause ?? []).length > 0;
  const own = ({ fields, outer }) =>
    (fields.length === 2 && fields[0] === table && (outer || !shadowed)) ||
    (fields.length === 1 && outer && !using);
  const branches =
    where.BoolExpr?.boolop === 'OR_EXPR' ? where.BoolExpr.args : [where];
  return branches.every((branch) => columns(branch).some(own));
}

// True when `node` adds a foreign key whose delete action deletes rows or
// sets their columns.
export function addsCascadingKey(node) {
  let found = false;
  JSON.stringify(node ?? null, (key, value) => {
    if (
      key === 'Constraint' &&
      value?.contype === 'CONSTR_FOREIGN' &&
      ['c', 'n', 'd'].includes(value.fk_del_action)
    )
      found = true;
    return value;
  });
  return found;
}
