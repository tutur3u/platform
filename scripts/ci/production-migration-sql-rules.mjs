// Statement-level rules of the migration SQL classifier
// (production-migration-sql-classify.mjs) that read parse-tree nodes:
// SQL runner names, search paths, renames and DELETE conditions.
import {
  CRON_COMMAND,
  RUNNER_SCHEMAS,
  SCHEMA_SQL_RUNNERS,
  SQL_RUNNERS,
} from './production-migration-sql-policy.mjs';

export const names = (list) =>
  (list ?? []).map((item) => item.String?.sval?.toLowerCase() ?? '');
export const constant = (node) =>
  (node?.TypeCast ? node.TypeCast.arg : node)?.A_Const;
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
        found.push({ fields: names(value.fields), outer });
      else columns(value, outer && key !== 'subselect', found);
    }
  return found;
}

// Names that ranges in `node` (FROM items and subqueries) bring into scope.
function rangeNames(node, found = new Set()) {
  if (Array.isArray(node)) for (const item of node) rangeNames(item, found);
  else if (node && typeof node === 'object')
    for (const [key, value] of Object.entries(node)) {
      if (key === 'RangeVar')
        found.add((value.alias?.aliasname ?? value.relname)?.toLowerCase());
      else if (key === 'alias') found.add(value?.aliasname?.toLowerCase());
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
// no range in the condition reuses that name.
export function filtersRows(body) {
  const where = body.whereClause;
  if (where?.A_Const?.boolval && !where.A_Const.boolval.boolval) return true;
  if (!where) return false;
  const table = (
    body.relation?.alias?.aliasname ?? body.relation?.relname
  )?.toLowerCase();
  const shadowed = rangeNames(where).has(table);
  const using = (body.usingClause ?? []).length > 0;
  const own = ({ fields, outer }) =>
    (fields.length === 2 && fields[0] === table && (outer || !shadowed)) ||
    (fields.length === 1 && outer && !using);
  const branches =
    where.BoolExpr?.boolop === 'OR_EXPR' ? where.BoolExpr.args : [where];
  return branches.every((branch) => columns(branch).some(own));
}
