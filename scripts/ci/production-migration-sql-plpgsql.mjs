// Reads PL/pgSQL bodies for the migration SQL classifier
// (production-migration-sql-classify.mjs): each SQL statement and
// expression a body runs, constant EXECUTE strings among them, is read as
// the classifier reads a file's statements.
import { parsePlpgsql, SqlParseError } from './pg-parser.mjs';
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
  const { aliases, records } = declared;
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
    plWalk(c, functions[0], line, line, depth);
  });
}

// `dynamicField` names the field of `node` that holds a query run as text.
function plWalk(c, node, line, base, depth, dynamicField) {
  if (Array.isArray(node)) {
    for (const item of node) plWalk(c, item, line, base, depth);
    return;
  }
  if (node === null || typeof node !== 'object') return;
  const here = typeof node.lineno === 'number' ? base + node.lineno - 1 : line;
  for (const [key, value] of Object.entries(node)) {
    if (key === 'PLpgSQL_expr') plExpr(c, value, here, depth, false);
    else if (key === dynamicField && value?.PLpgSQL_expr)
      plExpr(c, value.PLpgSQL_expr, here, depth, true);
    else plWalk(c, value, here, base, depth, DYNAMIC_SQL[key]);
  }
}

function plExpr(c, { query, parseMode }, line, depth, dynamic) {
  if (parseMode === 0 && !dynamic) return c.sqlText(query, line, depth);
  let expression = query;
  if (parseMode >= 3) {
    const select = assignmentAsSelect(query);
    if (select) return c.sqlText(select, line, depth);
    return c.add(`unreadable-body (assignment ${query.slice(0, 40)})`, line);
  }
  const select = `SELECT ${expression}`;
  if (!dynamic) return c.sqlText(select, line, depth);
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
  c.sqlText(sql, line, depth + 1);
}
