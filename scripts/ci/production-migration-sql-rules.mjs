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
// unqualified `text`, or one quoted name such as "pg_catalog.text", can name
// a domain over one of them.
export const constant = (node) => {
  const cast = node?.TypeCast;
  if (!cast) return node?.A_Const;
  const type = cast.typeName;
  const [schema, name, ...rest] = exact(type?.names);
  const plain =
    schema === 'pg_catalog' &&
    name === 'text' &&
    rest.length === 0 &&
    !type.typmods &&
    !type.arrayBounds;
  return plain ? cast.arg?.A_Const : undefined;
};
export const stringConst = (node) => constant(node)?.sval?.sval;

// A search_path that names a schema of SQL or job runners, or that the
// guard cannot read. `$user` names the current role's schema, which a role
// change can make a runner schema.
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
    .some((schema) => schema === '$user' || RUNNER_SCHEMAS.has(schema));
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

// The new name of a routine that RENAME renames, else undefined.
export const routineRename = (body) =>
  ROUTINES.has(body.renameType) ? body.newname : undefined;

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
      else if (key === 'alias' || key === 'join_using_alias')
        found.add(value?.aliasname);
      rangeNames(value, found);
    }
  return found;
}

// True when a DELETE's condition reads a column of the table it deletes
// from in each OR branch, and in one conjunct of each AND, or the condition
// is the literal false. A branch that reads none keeps every row or none,
// and DELETE then empties the table as TRUNCATE does. Outside subqueries a
// column counts when qualified by the table's name, or unqualified when no
// USING list brings other columns into scope. Inside one it counts when
// qualified by the table's name and no range in the condition reuses that
// name. Names compare as PostgreSQL folded them. In a routine, `variables`
// holds the routine, parameter, variable, alias and block names that can
// qualify a value instead of a column.
export const deleteName = (body) =>
  body.relation?.alias?.aliasname ?? body.relation?.relname;

export function filtersRows(body, variables = new Set()) {
  const where = body.whereClause;
  if (where?.A_Const?.boolval && !where.A_Const.boolval.boolval) return true;
  if (!where) return false;
  const table = deleteName(body);
  if (variables.has(table)) return false;
  const ranges = rangeNames(where);
  const shadowed = ranges.has(table) || ranges.has('*');
  const using = (body.usingClause ?? []).length > 0;
  const own = ({ fields, outer }) =>
    (fields.length === 2 && fields[0] === table && (outer || !shadowed)) ||
    (fields.length === 1 && outer && !using);
  const reads = (node) => {
    const { boolop, args } = node.BoolExpr ?? {};
    if (boolop === 'OR_EXPR') return args.every(reads);
    if (boolop === 'AND_EXPR') return args.some(reads);
    return columns(node).some(own);
  };
  return reads(where);
}

// True when ALTER TABLE commands `cmds` add a foreign key whose delete action
// deletes rows or sets their columns, or attach a partition, which takes the
// foreign keys of its new parent.
export function addsCascadingKey(cmds) {
  let found = false;
  JSON.stringify(cmds ?? null, (key, value) => {
    if (
      (key === 'Constraint' &&
        value?.contype === 'CONSTR_FOREIGN' &&
        ['c', 'n', 'd'].includes(value.fk_del_action)) ||
      (key === 'AlterTableCmd' && value?.subtype === 'AT_AttachPartition')
    )
      found = true;
    return value;
  });
  return found;
}

const CASCADING_DELETE =
  'delete-cascade (DELETE where a cascading foreign key is added to a table)';

// Findings that the statements of several migration files make together,
// as lists for each of `inspections` (see inspectMigrationSql). A foreign key
// added in one file turns a DELETE in any of them into deletes of other
// tables; a routine renamed to a table's name turns that name in its body
// from the table into a qualifier of its parameters.
export function jointFindings(inspections) {
  const cascades = inspections.some(({ cascades }) => cascades.length > 0);
  const renamed = new Set(inspections.flatMap(({ renames }) => renames));
  return inspections.map(({ deletes }) => {
    const found = [];
    for (const { line, table } of deletes) {
      if (cascades) found.push({ kind: CASCADING_DELETE, line });
      if (renamed.has(table))
        found.push({ kind: 'delete-all (routine renamed to the table)', line });
    }
    return found;
  });
}
