// Statement-level rules of the migration SQL classifier
// (production-migration-sql-classify.mjs) that read parse-tree nodes:
// SQL runner names, search paths, renames and DELETE conditions.
import {
  CRON_COMMAND,
  DATA_REMOVERS,
  PLAIN_CLOCKS,
  PLAIN_NODES,
  PLAIN_TYPES,
  SAFE_SETTINGS,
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

// The finding for setting `name` (lowercased) to `value`: a string, null for
// its default, or undefined when the guard cannot read it. A role named like
// a runner schema makes the default search_path's `$user` name that schema.
export function settingFinding(name, value) {
  // standard_conforming_strings off would read a backslash as escape.
  if ([name, value].some((text) => text?.includes('\\')))
    return 'unknown (setting value with a backslash)';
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
const BOOLEAN_TESTS = {
  IS_FALSE: OPPOSITE,
  IS_NOT_FALSE: SAME,
  IS_NOT_TRUE: OPPOSITE,
  IS_TRUE: SAME,
};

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

// Names that values in `node` may call as functions of a row: PostgreSQL
// reads c.f and (c).f as f(c) when c has no column f.
function attributes(node) {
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
// conditions read. Functions of a row that look like columns (see
// attributes) are checked against routines pending migrations make.
function plainValues(select, scope) {
  const clauses = [...valueClauses(select), select.groupClause];
  scope.calls.push(...attributes(clauses));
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
// decide the condition.
function anyOf(scope, checks) {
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
  const known = joins && !limited(select) && plainValues(select, scope);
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
  if (node.BooleanTest)
    return reads(
      node.BooleanTest.arg,
      scope,
      outer,
      polarity * (BOOLEAN_TESTS[node.BooleanTest.booltesttype] ?? UNKNOWN)
    );
  const values = (select) => reads(select.targetList, scope, false, UNKNOWN);
  // `x op ANY (ARRAY(query))` holds as `x op ANY (query)`, and likewise
  // ALL. Every row satisfies ALL over an empty array, so under ALL, or ANY
  // where the condition holds when it is false, an array a query computes or
  // EXECUTE ... USING binds to $n decides whatever the tested value reads.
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
    if (
      next !== SAME &&
      /"(?:SubLink|SelectStmt|ParamRef)"/u.test(JSON.stringify(rexpr))
    )
      return false;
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
  return anyOf(scope, each(Object.values(node), UNKNOWN));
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

//
// `unseen` lists the relations a query reads where the condition holds when
// that query returns no rows: an empty one there matches every row. `calls`
// lists the names such a query may call as functions of a row. `plain` and
// `attributes` are read across pending files (see plainDelete).
export function deleteFilter(body, variables = new Set()) {
  const where = body.whereClause;
  const unseen = [];
  const calls = [];
  const across = { plain: plainDelete(body), attributes: attributes(where) };
  if (where?.A_Const?.boolval && !where.A_Const.boolval.boolval)
    return { filters: true, unseen, calls, ...across };
  if (!where) return { filters: false, unseen, calls, ...across };
  const table = deleteName(body);
  if (variables.has(table)) return { filters: false, unseen, calls, ...across };
  const ranges = rangeNames(where);
  const shadowed = ranges.has(table) || ranges.has('*');
  const using = (body.usingClause ?? []).length > 0;
  const own = ({ fields, outer }) =>
    (fields.length === 2 && fields[0] === table && (outer || !shadowed)) ||
    (fields.length === 1 && outer && !using);
  const filters = reads(where, { own, unseen, calls });
  return { filters, unseen, calls, ...across };
}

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
// PostgreSQL searches pg_catalog first unless a search_path lists it after
// another schema. A setting name the guard cannot read refuses on its own.
export function reshapingSetting(name, value) {
  if (name !== 'search_path')
    return !SAFE_SETTINGS.has(name) && !/^enable_/u.test(name);
  if (value === null) return false;
  return value === undefined || pathSchemas(value).indexOf('pg_catalog') > 0;
}

// True when statement `body` of kind `type` can change how a later DELETE
// condition reads its table without naming it: an extension adds functions,
// operators, casts and settings, a renamed enum label changes what stored
// values equal, and a renamed composite attribute renames typed columns.
export const reshapingStatement = (type, body) =>
  type === 'CreateExtensionStmt' ||
  (type === 'AlterEnumStmt' && body.oldVal !== undefined) ||
  (type === 'RenameStmt' && body.renameType === 'OBJECT_ATTRIBUTE');

// True when RangeVar `range` names a temporary relation, whose row type
// PostgreSQL finds before pg_catalog's types.
export const temporary = (range) =>
  range?.relpersistence === 't' || /^pg_temp/iu.test(range?.schemaname ?? '');

// True when which rows DELETE statement `body` deletes follows only from
// its table's columns, constants of built-in types, parameters and
// variables, compared with built-in operators: no USING list, and a
// condition without calls, subqueries, collations, field selection or
// operators named with a schema. Such a condition cannot read a CTE, and the
// DELETE does not see rows its CTEs write. Rows a statement in another
// pending file writes or reads cannot decide it (see jointFindings).
export function plainDelete(body) {
  if ((body.usingClause ?? []).length > 0) return false;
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
