// Statement-level rules of the migration SQL classifier
// (production-migration-sql-classify.mjs) that read parse-tree nodes:
// SQL runner names, search paths, renames and DELETE conditions.
import {
  CRON_COMMAND,
  RUNNER_SCHEMAS,
  SQL_RUNNER_SCHEMAS,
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
  SQL_RUNNERS.has(name) || SQL_RUNNER_SCHEMAS.has(schema);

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

// How a condition's truth follows a boolean part of it: the same, the
// opposite, or unknown (any other expression, such as a comparison or a
// scalar subquery).
const SAME = 1;
const OPPOSITE = -1;
const UNKNOWN = 0;
const BOOLEAN_TESTS = {
  IS_FALSE: OPPOSITE,
  IS_NOT_FALSE: SAME,
  IS_NOT_TRUE: OPPOSITE,
  IS_TRUE: SAME,
};

// True when evaluating `node`, whose truth decides the condition as
// `polarity` says, reads a column reference for which `own` holds, given
// whether it lies outside subqueries: in some operand of most expressions,
// in every branch of an OR and in one of an AND. Where the condition holds
// when such a part is false, an AND is an OR and an OR an AND; where that is
// unknown, both need every branch.
function reads(node, own, outer = true, polarity = SAME) {
  if (Array.isArray(node))
    return node.some((item) => reads(item, own, outer, polarity));
  if (!node || typeof node !== 'object') return false;
  if (node.ColumnRef)
    return own({ fields: exact(node.ColumnRef.fields), outer });
  const each = (list, next = polarity, inner = outer) =>
    (list ?? []).map((item) => reads(item, own, inner, next));
  const { boolop, args } = node.BoolExpr ?? {};
  if (boolop === 'NOT_EXPR') return each(args, -polarity).some(Boolean);
  if (boolop === 'OR_EXPR')
    return polarity === OPPOSITE
      ? each(args).some(Boolean)
      : each(args).every(Boolean);
  if (boolop === 'AND_EXPR')
    return polarity === SAME
      ? each(args).some(Boolean)
      : each(args).every(Boolean);
  if (node.TypeCast) return reads(node.TypeCast.arg, own, outer, polarity);
  if (node.BooleanTest)
    return reads(
      node.BooleanTest.arg,
      own,
      outer,
      polarity * (BOOLEAN_TESTS[node.BooleanTest.booltesttype] ?? UNKNOWN)
    );
  // EXISTS holds as its query's condition does.
  const link = node.SubLink;
  if (link?.subLinkType === 'EXISTS_SUBLINK') {
    const { whereClause, ...rest } = link.subselect?.SelectStmt ?? {};
    return (
      reads(whereClause, own, false, polarity) ||
      reads(rest, own, false, UNKNOWN)
    );
  }
  // A query nests as a SubLink's subselect or as a tagged SelectStmt, such
  // as the query of JSON_ARRAY(SELECT ...).
  return Object.entries(node).some(([key, value]) =>
    reads(
      value,
      own,
      outer && key !== 'subselect' && key !== 'SelectStmt',
      UNKNOWN
    )
  );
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
// from (see reads), or the condition is the literal false. A branch that reads none keeps every row or none,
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
  return reads(where, own);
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
