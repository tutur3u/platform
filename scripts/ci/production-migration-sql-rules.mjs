// Statement-level rules of the migration SQL classifier
// (production-migration-sql-classify.mjs) that read parse-tree nodes:
// SQL runner names, search paths, renames and DELETE conditions.
import {
  ADMITTED,
  ADMITTED_ALTER_TABLE,
  CRON_COMMAND,
  DATA_REMOVERS,
  PLAIN_CLOCKS,
  PLAIN_NODES,
  PLAIN_TYPES,
  RUNNER_SCHEMAS,
  SQL_RUNNER_SCHEMAS,
  SQL_RUNNERS,
} from './production-migration-sql-policy.mjs';

// Identifiers as PostgreSQL folded them, and lowercased for matching names
// the guard refuses whatever their case.
export const exact = (list) =>
  (list ?? []).map((item) => item.String?.sval ?? '');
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

// Reads the AS and LANGUAGE options of a DO block or routine. The server
// refuses either one repeated, so such a list is not read (returns null).
export function optionReader(list = []) {
  const options = new Map();
  for (const { DefElem: option } of list) {
    if (option?.defname !== 'as' && option?.defname !== 'language') continue;
    if (options.has(option.defname)) return null;
    options.set(option.defname, option);
  }
  return (name) => options.get(name) ?? {};
}

// The single target of `SELECT <expr>` when the query has no other clause.
export function soleTarget(tree) {
  const stmts = tree.stmts ?? [];
  const select = stmts.length === 1 ? stmts[0].stmt.SelectStmt : undefined;
  if (!select || select.targetList?.length !== 1) return undefined;
  const extra = Object.keys(select).some(
    (key) => !['targetList', 'limitOption', 'op'].includes(key)
  );
  if (extra || select.op !== 'SETOP_NONE') return undefined;
  if (select.limitOption !== 'LIMIT_OPTION_DEFAULT') return undefined;
  return select.targetList[0].ResTarget?.val;
}

// A search_path that names a schema of SQL or job runners, or that the
// guard cannot read. `$user` names the current role's schema, which a role
// change can make a runner schema.
export function runnerPath(value) {
  if (value === undefined) return true;
  return pathSchemas(value).some(
    (schema) => schema === '$user' || RUNNER_SCHEMAS.has(schema)
  );
}

// The schemas search_path `value` lists, lowercased.
const pathSchemas = (value) =>
  value.split(',').map((part) =>
    part
      .trim()
      .replace(/^"(.*)"$/su, '$1')
      .toLowerCase()
  );

export const isSqlRunner = (name, schema) =>
  SQL_RUNNERS.has(name) || SQL_RUNNER_SCHEMAS.has(schema);

const ROUTINES = new Set([
  'OBJECT_AGGREGATE',
  'OBJECT_FUNCTION',
  'OBJECT_PROCEDURE',
  'OBJECT_ROUTINE',
]);

// True when a RENAME or SET SCHEMA moves a built-in routine, a SQL or job
// runner or a data remover away from the name the guard refuses, or moves an
// extension that installs functions.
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
    schema === 'pg_catalog' ||
    isSqlRunner(name, schema) ||
    DATA_REMOVERS.has(name) ||
    Object.hasOwn(CRON_COMMAND, name)
  );
}

// The new name of a routine that RENAME renames, or the name of one SET
// SCHEMA moves, else undefined.
export function routineRename(body) {
  if (ROUTINES.has(body.renameType)) return body.newname;
  if (!ROUTINES.has(body.objectType)) return undefined;
  const routine =
    body.object?.ObjectWithArgs?.objname ?? body.object?.List?.items;
  return exact(routine).at(-1);
}

const RELATIONS = new Set([
  'OBJECT_FOREIGN_TABLE',
  'OBJECT_MATVIEW',
  'OBJECT_SEQUENCE',
  'OBJECT_TABLE',
  'OBJECT_VIEW',
]);

// The new name of a relation that RENAME renames, or the name of a view
// ALTER VIEW ... SET SCHEMA moves into another schema, else undefined.
export function relationRename(body) {
  if (RELATIONS.has(body.renameType)) return body.newname;
  const view = ['OBJECT_MATVIEW', 'OBJECT_VIEW'].includes(body.objectType);
  return view ? body.relation?.relname : undefined;
}

// Names of the sequences statement `body` of kind `type` makes by name:
// CREATE SEQUENCE, and identity columns given a SEQUENCE NAME. Sequences
// PostgreSQL names end in `seq` and digits (see SEQUENCE_NAME).
export function madeSequences(type, body) {
  if (type === 'CreateSeqStmt') return [body.sequence?.relname];
  if (type !== 'CreateStmt' && type !== 'AlterTableStmt') return [];
  const found = [];
  JSON.stringify(body, (key, value) => {
    if (key === 'DefElem' && value?.defname === 'sequence_name')
      found.push(exact(value.arg?.List?.items ?? [value.arg]).at(-1));
    return value;
  });
  return found;
}

// A name PostgreSQL gives the sequence of a serial or identity column, or a
// relation named like one.
export const SEQUENCE_NAME = /seq\d*$/u;

// A sequence restart hands out values that rows already hold.
const SEQUENCE_RESTART = 'sequence-restart (sequence or identity RESTART)';
const restarts = (options) =>
  (options ?? []).some((option) => option.DefElem?.defname === 'restart');

// The finding for a statement of kind `type` with parse tree `body` that no
// case of the classifier reads: one outside the allowlist, a ROLLBACK, which
// undoes statements the guard reads as done, or a sequence restart.
export function otherFinding(type, body) {
  if (!ADMITTED.has(type) || `${body.kind}`.includes('ROLLBACK'))
    return `unknown (${type})`;
  if (type === 'AlterSeqStmt' && restarts(body.options))
    return SEQUENCE_RESTART;
}

// The finding for ALTER TABLE command `cmd` that the classifier does not read
// otherwise: one outside the allowlist, or an identity column RESTART.
export function alterTableFinding(cmd) {
  if (!ADMITTED_ALTER_TABLE.has(cmd?.subtype))
    return `unknown (ALTER TABLE ${cmd?.subtype})`;
  if (cmd.subtype === 'AT_SetIdentity' && restarts(cmd.def?.List?.items))
    return SEQUENCE_RESTART;
}

// The finding for setting `name` (lowercased) to `value`: a string, null for
// its default, or undefined when the guard cannot read it. A role named like
// a runner schema makes the default search_path's `$user` name that schema.
export function settingFinding(name, value) {
  // standard_conforming_strings off would read a backslash as escape.
  if ([name, value].some((text) => text?.includes('\\')))
    return 'unknown (setting value with a backslash)';
  // Any value but the default switches off triggers and foreign keys.
  if (name === 'session_replication_role' && value !== null)
    if (value?.toLowerCase() !== 'origin')
      return 'unknown (session_replication_role switches off triggers)';
  // A default search_path is one the guard cannot read.
  if (name === 'search_path' && (value === null || runnerPath(value)))
    return 'unknown (search_path names a runner schema)';
  if (
    ['role', 'session_authorization'].includes(name) &&
    (value === undefined || RUNNER_SCHEMAS.has(value?.toLowerCase()))
  )
    return 'unknown (role named like a runner schema)';
}

// How a condition's truth follows a boolean part of it: the same, the
// opposite, or unknown (any other expression, such as a comparison or a
// scalar subquery).
const SAME = 1;
const OPPOSITE = -1;
const UNKNOWN = 0;

// The join conditions that decide which rows FROM items `items` yield, or
// null when those rows also depend on something else: a FROM item other
// than a named relation or a join, or, where the condition holds when the
// query returns no rows (`strict`), an outer, USING or NATURAL join. Every
// row of an outer join's preserved side reaches its result, so conditions
// inside its other side decide nothing.
function joinConditions(items, strict, found = []) {
  for (const item of items ?? []) {
    if (item.RangeVar) continue;
    const join = item.JoinExpr;
    if (!join) return null;
    const inner = join.jointype === 'JOIN_INNER';
    if (strict && (!inner || join.usingClause || join.isNatural)) return null;
    if (inner && join.quals) found.push(join.quals);
    const sides = {
      JOIN_INNER: [join.larg, join.rarg],
      JOIN_LEFT: [join.larg],
      JOIN_RIGHT: [join.rarg],
    }[join.jointype];
    if (!joinConditions(sides, strict, found)) return null;
  }
  return found;
}

// Whether `node` holds a node of kind `kind`.
const holds = (node, kind) =>
  JSON.stringify(node ?? null).includes(`"${kind}"`);

// The names every column reference in `node` ends with: a column of the
// DELETE's table, or of a parent whose renamed column its partitions and
// children take.
function columns(node) {
  const found = [];
  JSON.stringify(node ?? null, (key, value) => {
    const last = key === 'ColumnRef' ? value.fields?.at(-1)?.String : null;
    if (last) found.push(last.sval);
    return value;
  });
  return found;
}

// Names that values in `node` may call as functions of a row: PostgreSQL
// reads c.f and (c).f as f(c) when c has no column f.
export function attributes(node) {
  const found = [];
  JSON.stringify(node ?? null, (key, value) => {
    const last = key === 'ColumnRef' ? value.fields?.at(-1)?.String : null;
    if (last && value.fields.length > 1) found.push(last.sval);
    if (key === 'A_Indirection')
      for (const item of value.indirection ?? [])
        if (item.String) found.push(item.String.sval);
    return value;
  });
  return found;
}

// The parts of query `select` that compute its values: its target list and
// its ORDER BY, DISTINCT ON and window clauses.
const valueClauses = (select) => [
  select.targetList,
  select.sortClause,
  select.distinctClause,
  select.windowClause,
];

// True when query `select` may return a row whatever its WHERE clause and
// join conditions read: one that groups into a grand total (GROUP BY (),
// ROLLUP, CUBE or GROUPING SETS), or has no GROUP BY but a HAVING clause or
// a value that may aggregate: a call, an SQL/JSON aggregate or a function of
// a row (see attributes).
function totals(select) {
  if (holds(select.groupClause, 'GroupingSet')) return true;
  if ((select.groupClause ?? []).length > 0) return false;
  const values = valueClauses(select);
  return (
    Boolean(select.havingClause) ||
    holds(values, 'FuncCall') ||
    /"Json\w*Agg"/u.test(JSON.stringify(values)) ||
    attributes(values).length > 0
  );
}

// True when LIMIT, OFFSET, a CTE or a locking clause (SKIP LOCKED) of query
// `select` can take rows from it whatever its conditions read.
const limited = (select) =>
  Boolean(
    select.withClause ||
    select.limitCount ||
    select.limitOffset ||
    (select.lockingClause ?? []).length > 0
  );

// True when every value query `select` computes or groups by is a column or
// a constant: a set-returning call there can return no rows whatever its
// conditions read.
function plainValues(select) {
  const clauses = [...valueClauses(select), select.groupClause];
  const plain = (node) => {
    while (node?.TypeCast) node = node.TypeCast.arg;
    return Boolean(node?.ColumnRef || node?.A_Const);
  };
  return clauses.every((list) =>
    (list ?? []).every((item) => {
      if (item.ResTarget) return plain(item.ResTarget.val);
      if (item.SortBy) return plain(item.SortBy.node);
      return Object.keys(item).length === 0 || plain(item);
    })
  );
}

// Whether one of `checks` passes, keeping the unseen relations (see
// deleteFilter) of the passing check with the fewest: the others need not
// decide the condition. Within an expression other than AND, OR and NOT
// (`scope.branching`), whose value may come from any part, it keeps those
// of every check.
function anyOf(scope, checks) {
  if (scope.branching) return checks.map((check) => check()).some(Boolean);
  let best;
  for (const check of checks) {
    const saved = scope.unseen;
    scope.unseen = [];
    const passes = check();
    const found = scope.unseen;
    scope.unseen = saved;
    if (passes && (!best || found.length < best.length)) best = found;
  }
  if (best) scope.unseen.push(...best);
  return best !== undefined;
}

// Whether all of `checks` pass, keeping the unseen relations of all.
function allOf(checks) {
  let passes = true;
  for (const check of checks) passes = check() && passes;
  return passes;
}

// True when whether query `select` returns rows, which decides the condition
// as `polarity` says, depends on a target column: through its WHERE and
// HAVING clauses and inner-join conditions, or `extra` parts such as the
// tested value of IN (functions of the query). A query that returns a grand
// total row (see totals) counts by its `extra` parts only. Where the
// condition holds when the query returns no rows, every such part must read
// one, and rows that depend on anything else do not count: a CTE, LIMIT,
// OFFSET or locking clause, a FROM item other than a relation or inner join,
// a value other than a column or constant, or a set operation other than
// UNION. Each branch of a set operation must read one.
function readsQuery(select, scope, polarity, extra = []) {
  if (!select) return false;
  const strict = polarity !== SAME;
  if (select.op && select.op !== 'SETOP_NONE') {
    if (strict && (select.op !== 'SETOP_UNION' || limited(select)))
      return false;
    return allOf(
      [select.larg, select.rarg].map(
        (branch) => () => readsQuery(branch, scope, UNKNOWN, extra)
      )
    );
  }
  // The relations its values read decide what it returns.
  JSON.stringify([select.targetList, select.valuesLists], (key, value) => {
    if (key === 'RangeVar') scope.unseen.push(value.relname);
    return value;
  });
  // Where how the condition follows the rows is unknown, a query that may
  // return a grand total row decides it whatever its conditions read.
  if (polarity === UNKNOWN && totals(select)) return false;
  const joins = joinConditions(select.fromClause, strict);
  // Relations whose rows such a condition depends on as they are.
  if (strict)
    JSON.stringify(select.fromClause ?? null, (key, value) => {
      if (key === 'RangeVar') scope.unseen.push(value.relname);
      return value;
    });
  const own =
    !strict && totals(select)
      ? []
      : [select.whereClause, select.havingClause, ...(joins ?? [])];
  const parts = [
    ...own
      .filter(Boolean)
      .map((node) => () => reads(node, scope, false, polarity)),
    ...extra.map((part) => () => part(select)),
  ];
  if (!strict) return anyOf(scope, parts);
  const known = joins && !limited(select) && plainValues(select);
  return Boolean(known) && parts.length > 0 && allOf(parts);
}

// True when evaluating `node`, whose truth decides the condition as
// `polarity` says, reads a column reference for which `scope.own` holds, given
// whether it lies outside subqueries: in some operand of most expressions,
// in every branch of an OR and in one of an AND. Where the condition holds
// when such a part is false, an AND is an OR and an OR an AND; where that is
// unknown, both need every branch. Subqueries count by readsQuery.
function reads(node, scope, outer = true, polarity = SAME) {
  const each = (list, next = polarity) =>
    (list ?? []).map((item) => () => reads(item, scope, outer, next));
  if (Array.isArray(node)) return anyOf(scope, each(node));
  if (!node || typeof node !== 'object') return false;
  if (node.ColumnRef)
    return scope.own({ fields: exact(node.ColumnRef.fields), outer });
  const { boolop, args } = node.BoolExpr ?? {};
  if (boolop === 'NOT_EXPR') return anyOf(scope, each(args, -polarity));
  if (boolop === 'OR_EXPR')
    return polarity === OPPOSITE ? anyOf(scope, each(args)) : allOf(each(args));
  if (boolop === 'AND_EXPR')
    return polarity === SAME ? anyOf(scope, each(args)) : allOf(each(args));
  if (node.TypeCast) return reads(node.TypeCast.arg, scope, outer, polarity);
  // IS [NOT] TRUE and IS [NOT] FALSE turn a null part into a truth, which
  // IS NOT, or NOT around the test, makes the condition's.
  if (node.BooleanTest)
    return reads(node.BooleanTest.arg, scope, outer, UNKNOWN);
  const values = (select) => reads(select.targetList, scope, false, UNKNOWN);
  // `x op ANY (ARRAY(query))` holds as `x op ANY (query)`, and likewise
  // ALL. Every row satisfies ALL over an empty array, so under ALL, or ANY
  // where the condition holds when it is false, an array a query computes, or
  // EXECUTE ... USING, a routine's caller or a variable's initializer binds
  // to a parameter or variable, decides whatever the tested value reads: so
  // there the array holds only constants and the table's own columns (a
  // qualified name other than the table's may name a routine's parameter
  // under a name the routine takes later).
  const quantified = node.A_Expr?.kind;
  if (quantified === 'AEXPR_OP_ANY' || quantified === 'AEXPR_OP_ALL') {
    const { lexpr, rexpr } = node.A_Expr;
    const next = quantified === 'AEXPR_OP_ALL' ? -polarity : polarity;
    const tested = [() => reads(lexpr, scope, outer, UNKNOWN)];
    if (rexpr?.SubLink?.subLinkType === 'ARRAY_SUBLINK')
      return readsQuery(
        rexpr.SubLink.subselect?.SelectStmt,
        scope,
        next,
        tested
      );
    if (next !== SAME && !constantArray(rexpr, scope, outer)) return false;
  }
  const link = node.SubLink;
  if (link) {
    const query = link.subselect?.SelectStmt;
    const tested = link.testexpr
      ? [() => reads(link.testexpr, scope, outer, UNKNOWN)]
      : [];
    // `x IN (query)` holds as EXISTS over the query with `x = value`, and
    // `x op ALL (query)` as NOT EXISTS with `NOT (x op value)`.
    if (link.subLinkType === 'EXISTS_SUBLINK')
      return readsQuery(query, scope, polarity);
    if (link.subLinkType === 'ANY_SUBLINK')
      return readsQuery(query, scope, polarity, tested);
    if (link.subLinkType === 'ALL_SUBLINK')
      return readsQuery(query, scope, -polarity, tested);
    return readsQuery(query, scope, UNKNOWN, [...tested, values]);
  }
  // A query outside a SubLink, such as that of JSON_ARRAY(SELECT ...).
  if (node.SelectStmt)
    return readsQuery(node.SelectStmt, scope, UNKNOWN, [values]);
  // Any operand of another expression, such as a comparison, IN list,
  // CASE or COALESCE, may decide its value, so the relations of each count.
  if (scope.branching) return anyOf(scope, each(Object.values(node), UNKNOWN));
  scope.branching = true;
  const found = anyOf(scope, each(Object.values(node), UNKNOWN));
  scope.branching = false;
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
// from (see reads), or the condition is the literal false. A branch that reads none keeps every row or none,
// and DELETE then empties the table as TRUNCATE does. Outside subqueries a
// column counts when qualified by the table's name, or unqualified when no
// USING list brings other columns into scope and no parameter or variable
// (FOUND and the trigger variables among them) has its name. Inside one it counts when
// qualified by the table's name and no range in the condition reuses that
// name. Names compare as PostgreSQL folded them. In a routine, `variables`
// holds the routine, parameter, variable, alias and block names that can
// qualify a value instead of a column.
export const deleteName = (body) =>
  body.relation?.alias?.aliasname ?? body.relation?.relname;

//
// `unseen` lists the relations a query reads where the condition holds when
// that query returns no rows: an empty one there matches every row.
// `plain` and `columns` are read across pending files (see plainDelete and
// jointFindings).
export function deleteFilter(body, variables = new Set()) {
  const where = body.whereClause;
  const unseen = [];
  const plain = plainDelete(body, variables);
  const across = { plain, columns: columns(where) };
  if (where?.A_Const?.boolval && !where.A_Const.boolval.boolval)
    return { filters: true, unseen, ...across };
  if (!where) return { filters: false, unseen, ...across };
  const table = deleteName(body);
  if (variables.has(table)) return { filters: false, unseen, ...across };
  const ranges = rangeNames(where);
  const shadowed = ranges.has(table) || ranges.has('*');
  const using = (body.usingClause ?? []).length > 0;
  const own = ({ fields, outer }) =>
    (fields.length === 2 && fields[0] === table && (outer || !shadowed)) ||
    (fields.length === 1 && outer && !using && !variables.has(fields[0]));
  const filters = reads(where, { own, unseen, variables });
  return { filters, unseen, ...across };
}

// Column references in `node` that start with a name in `variables`: a
// routine parameter, PL/pgSQL variable or qualifier.
function variableRefs(node, variables = new Set()) {
  const found = [];
  JSON.stringify(node ?? null, (key, value) => {
    const first = value?.fields?.[0]?.String?.sval;
    if (key === 'ColumnRef' && variables.has(first)) found.push(value);
    return value;
  });
  return found;
}

// Node kinds an array of constants may hold (see constantArray).
const ARRAY_NODES = new Set([
  'A_ArrayExpr',
  'A_Const',
  'ColumnRef',
  'Integer',
  'String',
  'TypeCast',
]);

// True when array expression `node` holds only constants, casts, array
// constructors and columns of the table (see scope.own).
function constantArray(node, scope, outer) {
  let constant = true;
  JSON.stringify(node ?? null, (key, value) => {
    if (/^[A-Z]/u.test(key) && !ARRAY_NODES.has(key)) constant = false;
    if (
      key === 'ColumnRef' &&
      !scope.own({ fields: exact(value.fields), outer })
    )
      constant = false;
    return value;
  });
  return constant;
}

// True when which rows DELETE statement `body` deletes follows only from
// its table's columns and constants of built-in types, compared with
// built-in operators: a table named with its schema, which no search_path
// redirects; outside PL/pgSQL (see `variables`, the qualifiers in scope);
// no USING list or WITH clause, whose statements run however many rows it
// deletes; a RETURNING list of columns only, which may otherwise run
// anything once for each row; and a condition without parameters or
// variables (whose values a caller or a record's columns decide), calls,
// subqueries, collations or operators named with a schema. The columns it
// reads are read across pending files as `columns` (see deleteFilter), and
// the fields its statement selects as its block's `attributes` (see
// readsInto). Rows a statement in another pending file
// writes or reads cannot decide it (see jointFindings).
export function plainDelete(body, variables = new Set()) {
  if ((body.usingClause ?? []).length > 0 || body.withClause) return false;
  if (
    (body.returningList ?? []).some((item) => !item.ResTarget?.val?.ColumnRef)
  )
    return false;
  if (body.relation?.schemaname === undefined) return false;
  // PL/pgSQL declares FOUND in every body, where control flow the guard
  // does not read decides whether a DELETE runs.
  if (variables.has('found')) return false;
  if (variableRefs(body.whereClause, variables).length > 0) return false;
  let plain = true;
  JSON.stringify(body.whereClause, (key, value) => {
    if (/^[A-Z]/u.test(key) && !PLAIN_NODES.has(key)) plain = false;
    if (key === 'A_Expr' && (value.name ?? []).length !== 1) plain = false;
    if (key === 'SQLValueFunction' && !PLAIN_CLOCKS.has(value.op))
      plain = false;
    if (key === 'TypeCast') {
      const [name, schema, ...rest] = exact(value.typeName?.names).reverse();
      if (
        !PLAIN_TYPES.has(name) ||
        (schema !== undefined && schema !== 'pg_catalog') ||
        rest.length > 0
      )
        plain = false;
    }
    return value;
  });
  return plain;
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

// The lowercased schema and name of RangeVar `range`, as one name.
export const tableOf = (range) =>
  `${range?.schemaname ?? 'public'}.${range?.relname}`.toLowerCase();
