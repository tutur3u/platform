// Loops over a query in PL/pgSQL bodies, for the migration SQL classifier
// (production-migration-sql-classify.mjs). A DELETE or UPDATE that reads the
// loop's variable runs once for each row the query returns, so the query
// decides the rows it changes:
//
//   FOR r IN SELECT id FROM users EXCEPT SELECT u FROM e LOOP
//     DELETE FROM users WHERE id = r.id;
//   END LOOP;
//
// deletes every row of `users` when `e` is empty, under a condition that
// compares a column. The guard cannot tell which rows the query returns, so
// it refuses the statement when it runs as the pending migrations apply (see
// jointFindings), also in a routine an earlier migration defines (see
// production-migration-sql-callees.mjs). One only stored in a routine does not
// refuse. TRUNCATE, which reads no variable, always does.
//
// Only the loop's own variable is followed, also under an ALIAS. A value a
// body copies to another variable, or passes to a routine, is not.
import { exact } from './production-migration-sql-rules.mjs';
import { readSql, SqlScanError } from './production-migration-sql-text.mjs';

export const LOOP_CHANGE = {
  DeleteStmt: 'loop-delete (DELETE of the rows a loop query returns)',
  UpdateStmt: 'loop-update (UPDATE of the rows a loop query returns)',
};

// Loops over a query's rows. The others loop over a query when the array or
// a bound they compute holds one, or reads the row of a loop around them.
const QUERY_LOOPS = new Set([
  'PLpgSQL_stmt_dynfors',
  'PLpgSQL_stmt_forc',
  'PLpgSQL_stmt_fors',
]);
const VALUE_LOOPS = new Set(['PLpgSQL_stmt_foreach_a', 'PLpgSQL_stmt_fori']);

// The parse tree of `sql`, or null when it cannot be read, which the
// classifier reports.
function treeOf(sql) {
  try {
    return readSql(sql);
  } catch (error) {
    if (!(error instanceof SqlScanError)) throw error;
    return null;
  }
}

// True when parse tree `tree` holds a node of a kind in `kinds`.
function holds(tree, kinds) {
  let found = false;
  JSON.stringify(tree, (key, value) => {
    if (kinds.includes(key)) found = true;
    return value;
  });
  return found;
}

// True when PL/pgSQL expression `expr` reads rows: it holds a subquery, or,
// as `array_agg(id) FROM users` does, a FROM clause of its own.
const holdsQuery = (expr) =>
  Boolean(expr) &&
  holds(treeOf(`SELECT ${expr.PLpgSQL_expr.query}`), ['SubLink', 'fromClause']);

// The names that hold a row of loop `node` of kind `kind` in its body: its
// variable or list of variables (a field's by its record), their aliases
// ([name, target] pairs) and its cursor, which WHERE CURRENT OF reads. Empty
// when the loop is over no query. `datums` are the routine's; `outer` and
// `qualifiers` are for readsLoop, of the loops around this one.
export function loopNames(kind, node, datums, aliases, outer, qualifiers) {
  if (
    !QUERY_LOOPS.has(kind) &&
    !(
      VALUE_LOOPS.has(kind) &&
      [node.expr, node.lower, node.upper, node.step].some(
        (expr) => holdsQuery(expr) || readsRow(expr, outer, qualifiers)
      )
    )
  )
    return [];
  const datum = node.var ?? datums[node.varno];
  const [{ refname, fields, recparentno }] = Object.values(datum);
  const record = datums[recparentno]?.PLpgSQL_rec.refname;
  const found = new Set(
    (fields ?? [{ name: record ?? refname }]).map(
      ({ name }) => name.split('.')[0]
    )
  );
  if (kind === 'PLpgSQL_stmt_forc')
    found.add(datums[node.curvar].PLpgSQL_var.refname);
  for (let size = 0; size < found.size;) {
    size = found.size;
    for (const [name, target] of aliases)
      if (found.has(target)) found.add(name);
  }
  return [...found];
}

// True when `tree` reads a name in `loop`, alone or after a block label or
// another of `qualifiers`.
function readsLoop(tree, loop, qualifiers) {
  let found = false;
  JSON.stringify(tree, (key, value) => {
    if (key === 'ColumnRef') {
      const [first, second] = exact(value.fields);
      if (loop.has(first) || (qualifiers.has(first) && loop.has(second)))
        found = true;
    }
    if (key === 'CurrentOfExpr' && loop.has(value.cursor_name)) found = true;
    return value;
  });
  return found;
}

const readsRow = (expr, loop, qualifiers) =>
  Boolean(expr) &&
  readsLoop(treeOf(`SELECT ${expr.PLpgSQL_expr.query}`), loop, qualifiers);

// The kinds of finding for SQL text `sql`, run in the body of loops whose
// names are `loop`: for each DELETE or UPDATE in a statement that reads one,
// or any when an expression in `params` (EXECUTE ... USING) does.
export function loopChanges(sql, loop, qualifiers, params = []) {
  if (loop.size === 0) return [];
  const bound = params.some((expr) => readsRow(expr, loop, qualifiers));
  const kinds = new Set();
  for (const { stmt } of treeOf(sql)?.stmts ?? [])
    if (bound || readsLoop(stmt, loop, qualifiers))
      for (const [type, kind] of Object.entries(LOOP_CHANGE))
        if (holds(stmt, [type])) kinds.add(kind);
  return [...kinds];
}
