// Reads PL/pgSQL bodies for the migration SQL classifier
// (production-migration-sql-classify.mjs): each SQL statement and
// expression a body runs, constant EXECUTE strings among them, is read as
// the classifier reads a file's statements.
import { parsePlpgsql, SqlParseError } from './pg-parser.mjs';
import { loopChanges, loopNames } from './production-migration-sql-loops.mjs';
import {
  DYNAMIC_SQL,
  TRIGGER_VARIABLES,
} from './production-migration-sql-policy.mjs';
import {
  constant,
  soleTarget,
  stringConst,
} from './production-migration-sql-rules.mjs';
import {
  assignmentAsSelect,
  lexicalCheck,
  plDeclarations,
  quotedSafely,
  readSql,
  retypeAsRecord,
  SqlScanError,
} from './production-migration-sql-text.mjs';

export const ESCAPED_CODE =
  'unknown (code with a backslash must be dollar-quoted)';

const MAX_RETYPES = 32;

// Compiles the PL/pgSQL body `source` inside the routine text that
// `routineText` builds around a body, for classifier `c`.
export function readPlpgsql(c, routineText, source, line, depth) {
  let body = source;
  let tree;
  try {
    lexicalCheck(source);
    for (let attempt = 0; !tree; attempt += 1) {
      const text = routineText(body);
      if (text === null)
        return c.add('unreadable-body (routine body not found)', line);
      try {
        tree = parsePlpgsql(text);
      } catch (error) {
        if (!(error instanceof SqlParseError)) throw error;
        const next =
          attempt < MAX_RETYPES && retypeAsRecord(body, error.message);
        if (!next) return c.add(`unreadable-body (${error.message})`, line);
        body = next;
      }
    }
  } catch (error) {
    if (!(error instanceof SqlScanError)) throw error;
    return c.add(`unreadable-body (${error.message})`, line);
  }
  const functions = tree.plpgsql_funcs ?? [];
  if (functions.length !== 1)
    return c.add('unreadable-body (no PL/pgSQL routine)', line);
  // ALIAS declarations and record initializers are read from the text.
  let declared;
  try {
    declared = plDeclarations(body, functions[0]);
  } catch (error) {
    if (!(error instanceof SqlScanError)) throw error;
    declared = error.message;
  }
  if (typeof declared === 'string')
    return c.add(`unreadable-body (${declared})`, line);
  const { aliases, records, targets } = declared;
  // Block labels and variables (NEW, OLD and TG_ too) qualify values.
  const labels = [];
  JSON.stringify(functions[0], (field, value) => {
    if (['label', 'refname'].includes(field) && typeof value === 'string')
      labels.push(value);
    return value;
  });
  c.withVariables([...labels, ...aliases, ...TRIGGER_VARIABLES], () => {
    for (const { initializer, line: at } of records)
      if (initializer !== null)
        c.sqlText(`SELECT ${initializer}`, line + at - 1, depth);
    const datums = functions[0].PLpgSQL_function?.datums ?? [];
    const routine = { base: line, depth, datums, targets };
    plWalk(c, functions[0], line, routine);
  });
}

const OPENS = new Set(['PLpgSQL_stmt_open', 'PLpgSQL_stmt_forc']);

// `routine` holds the body's first line (`base`), its nesting `depth`, the
// routine's datums and the targets of its aliases. `loop` holds the names
// that carry a row of the query loops around `node` (see loopNames).
function plWalk(c, node, line, routine, loop = new Set(), kind = '') {
  if (Array.isArray(node)) {
    for (const item of node) plWalk(c, item, line, routine, loop);
    return;
  }
  if (node === null || typeof node !== 'object') return;
  const { base, depth, datums, targets } = routine;
  const here = typeof node.lineno === 'number' ? base + node.lineno - 1 : line;
  const read = (expr, dynamic, params) => {
    const sql = plExpr(c, expr, here, depth, dynamic);
    if (sql !== undefined) change(sql, params);
  };
  const change = (sql, params) => {
    for (const found of loopChanges(sql, loop, c.variables, params))
      c.loops.push({
        kind: found,
        line: here,
        deferred: c.deferred,
        routine: c.routine,
      });
  };
  // A cursor's query reads the loop's row where it opens, not where the
  // declaration, which the walk classifies, stands.
  if (OPENS.has(kind)) {
    const query = datums[node.curvar]?.PLpgSQL_var?.cursor_explicit_expr;
    if (query) change(query.PLpgSQL_expr.query);
  }
  for (const [key, value] of Object.entries(node)) {
    if (key === 'PLpgSQL_expr') read(value, false);
    else if (key === DYNAMIC_SQL[kind] && value?.PLpgSQL_expr)
      read(value.PLpgSQL_expr, true, node.params);
    else {
      const own =
        key === 'body'
          ? loopNames(kind, node, datums, targets, loop, c.variables)
          : [];
      const inner = own.length > 0 ? new Set([...loop, ...own]) : loop;
      plWalk(c, value, here, routine, inner, key);
    }
  }
}

// Classifies the SQL a PLpgSQL_expr runs and returns it, or undefined when
// it cannot be read.
function plExpr(c, { query, parseMode }, line, depth, dynamic) {
  const read = (sql, at = depth) => {
    c.sqlText(sql, line, at);
    return sql;
  };
  if (parseMode === 0 && !dynamic) return read(query);
  if (parseMode >= 3) {
    const select = assignmentAsSelect(query);
    if (select) return read(select);
    return c.add(`unreadable-body (assignment ${query.slice(0, 40)})`, line);
  }
  const select = `SELECT ${query}`;
  if (!dynamic) return read(select);
  let tree;
  try {
    tree = readSql(select);
  } catch (error) {
    if (!(error instanceof SqlScanError)) throw error;
    return c.add(`unreadable-body (${error.message})`, line);
  }
  const target = soleTarget(tree);
  const sql = stringConst(target);
  if (sql === undefined)
    return c.add('unknown (EXECUTE of a computed string)', line);
  if (!quotedSafely(sql, select, constant(target)?.location))
    return c.add(ESCAPED_CODE, line);
  return read(sql, depth + 1);
}
