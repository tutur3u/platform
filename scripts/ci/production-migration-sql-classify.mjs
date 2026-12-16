// Classifies migration SQL from PostgreSQL's own parse tree (libpg_query, see
// pg-parser.mjs). Every statement must be of a kind the policy
// (production-migration-sql-policy.mjs) admits; a
// destructive statement or one of any other kind is a finding, and SQL that
// cannot be read as written throws SqlScanError. Both refuse automatic
// production application.
//
// Statements are read in every place SQL can run from a migration: the file's
// statements as the Supabase CLI sends them, DO blocks, SQL and PL/pgSQL
// routine bodies, constant EXECUTE strings and pg_cron job commands.
import { parsePlpgsql, parseSql, SqlParseError } from './pg-parser.mjs';
import {
  ADMITTED,
  ADMITTED_ALTER_TABLE,
  CRON_COMMAND,
  DROP_ANY,
  DROP_DESTRUCTIVE,
  DROP_RESTRICT_ONLY,
  DYNAMIC_SQL,
  LEXER_SETTINGS,
  SQL_RUNNERS,
} from './production-migration-sql-policy.mjs';
import { splitLikeSupabase } from './supabase-sql-split.mjs';

export class SqlScanError extends Error {}

const MAX_DEPTH = 8;

const names = (list) =>
  (list ?? []).map((item) => item.String?.sval?.toLowerCase() ?? '');
const stringConst = (node) => {
  const value = node?.TypeCast ? node.TypeCast.arg : node;
  return value?.A_Const?.sval?.sval;
};

// Reads the AS and LANGUAGE options of a DO block or routine. The server
// refuses either one repeated, so such a list is not read (returns null).
function optionReader(list = []) {
  const options = new Map();
  for (const { DefElem: option } of list) {
    if (option?.defname !== 'as' && option?.defname !== 'language') continue;
    if (options.has(option.defname)) return null;
    options.set(option.defname, option.arg);
  }
  return (name) => options.get(name);
}

// ALTER COLUMN ... TYPE ... USING an expression that never reads the column
// replaces its stored values (USING NULL clears it).
function rewritesColumn(cmd) {
  if (cmd?.subtype !== 'AT_AlterColumnType') return false;
  const using = cmd.def?.ColumnDef?.raw_default;
  if (!using) return false;
  let reads = false;
  JSON.stringify(using, (key, value) => {
    if (
      key === 'ColumnRef' &&
      names(value.fields).at(-1) === cmd.name.toLowerCase()
    )
      reads = true;
    return value;
  });
  return !reads;
}

function lineOf(text, index) {
  return text.slice(0, index).split(/\r\n?|\n/u).length;
}

// Skips the whitespace and comments that lead a statement's text.
function leadingTrivia(text) {
  let i = 0;
  for (;;) {
    while (i < text.length && /\s/u.test(text[i])) i += 1;
    if (text.startsWith('--', i)) {
      const end = text.slice(i).search(/[\r\n]/u);
      if (end === -1) return text.length;
      i += end;
    } else if (text.startsWith('/*', i)) {
      let depth = 0;
      do {
        if (text.startsWith('/*', i)) {
          depth += 1;
          i += 2;
        } else if (text.startsWith('*/', i)) {
          depth -= 1;
          i += 2;
        } else if (i >= text.length) return text.length;
        else i += 1;
      } while (depth > 0);
    } else return i;
  }
}

function charOffset(text, byteOffset) {
  return Buffer.from(text, 'utf8').subarray(0, byteOffset).toString('utf8')
    .length;
}

function readSql(text) {
  try {
    return parseSql(text);
  } catch (error) {
    if (error instanceof SqlParseError) throw new SqlScanError(error.message);
    throw error;
  }
}

class Classifier {
  findings = [];

  add(kind, line) {
    this.findings.push({ kind, line });
  }

  // Classifies the statements of `text`, whose first line is `line`.
  sqlText(text, line, depth) {
    if (depth > MAX_DEPTH) return this.add('unknown (nesting)', line);
    let tree;
    try {
      tree = readSql(text);
    } catch (error) {
      if (!(error instanceof SqlScanError)) throw error;
      return this.add(`unreadable-body (${error.message})`, line);
    }
    for (const raw of tree.stmts ?? []) {
      const start = charOffset(text, raw.stmt_location ?? 0);
      const first = start + leadingTrivia(text.slice(start));
      const end = raw.stmt_len
        ? charOffset(text, (raw.stmt_location ?? 0) + raw.stmt_len)
        : text.length;
      this.walk(raw.stmt, {
        text: text.slice(start, end),
        line: line + lineOf(text, first) - 1,
        depth,
      });
    }
  }

  walk(node, ctx) {
    if (Array.isArray(node)) {
      for (const item of node) this.walk(item, ctx);
      return;
    }
    if (node === null || typeof node !== 'object') return;
    for (const [key, value] of Object.entries(node)) {
      if (/^[A-Z]\w*Stmt$/u.test(key) && value && typeof value === 'object') {
        if (this.rule(key, value, ctx) === false) continue;
      } else if (key === 'FuncCall') {
        this.funcCall(value, ctx);
        this.walk(value.args, ctx);
        this.walk(value.agg_filter, ctx);
        this.walk(value.over, ctx);
        this.walk(value.agg_order, ctx);
        continue;
      } else if (key === 'RangeVar' || key === 'relation') {
        if (value?.relname?.toLowerCase() === 'pg_settings')
          this.add('unknown (pg_settings)', ctx.line);
      } else if (
        key === 'String' &&
        value?.sval?.toLowerCase() === 'set_config'
      ) {
        this.add('unknown (set_config named outside a call)', ctx.line);
      }
      this.walk(value, ctx);
    }
  }

  // Returns false when the statement's children need no generic walk.
  rule(type, body, ctx) {
    switch (type) {
      case 'TruncateStmt':
        this.add('truncate', ctx.line);
        return;
      case 'DeleteStmt':
        // Without WHERE, DELETE empties the table as TRUNCATE does.
        if (!body.whereClause) this.add('delete-all', ctx.line);
        return;
      case 'DropStmt':
        return this.drop(body, ctx);
      case 'AlterTableStmt':
        for (const { AlterTableCmd: cmd } of body.cmds ?? []) {
          if (cmd?.subtype === 'AT_DropColumn')
            this.add('drop-column', ctx.line);
          else if (rewritesColumn(cmd)) this.add('rewrite-column', ctx.line);
          else if (!ADMITTED_ALTER_TABLE.has(cmd?.subtype))
            this.add(`unknown (ALTER TABLE ${cmd?.subtype})`, ctx.line);
        }
        return;
      case 'InsertStmt':
      case 'UpdateStmt':
        // pg_cron runs the commands stored in its tables.
        if (body.relation?.schemaname?.toLowerCase() === 'cron')
          this.add(`unknown (writes cron.${body.relation.relname})`, ctx.line);
        return;
      case 'VariableSetStmt':
        if (LEXER_SETTINGS.has(body.name?.toLowerCase()))
          this.add(`unknown (SET ${body.name})`, ctx.line);
        return;
      case 'DoStmt':
        this.doBlock(body, ctx);
        return false;
      case 'CreateFunctionStmt':
        this.routine(body, ctx);
        return;
      default:
        if (!ADMITTED.has(type)) this.add(`unknown (${type})`, ctx.line);
    }
  }

  drop(body, ctx) {
    const kind = body.removeType;
    if (DROP_DESTRUCTIVE[kind]) this.add(DROP_DESTRUCTIVE[kind], ctx.line);
    else if (DROP_RESTRICT_ONLY.has(kind)) {
      if (body.behavior === 'DROP_CASCADE')
        this.add(`drop-cascade (${kind})`, ctx.line);
    } else if (!DROP_ANY.has(kind))
      this.add(`unknown (DROP ${kind})`, ctx.line);
    return false;
  }

  funcCall(call, ctx) {
    const [name, schema] = names(call.funcname).reverse();
    const args = (call.args ?? []).map((arg) => arg.NamedArgExpr ?? { arg });
    if (name === 'set_config') {
      const setting = stringConst(args[0]?.arg);
      if (setting === undefined || LEXER_SETTINGS.has(setting.toLowerCase()))
        this.add('unknown (set_config needs a plain setting name)', ctx.line);
    } else if (SQL_RUNNERS.has(name)) {
      this.add(`unknown (${name} runs SQL text)`, ctx.line);
    } else if (
      Object.hasOwn(CRON_COMMAND, name) &&
      (schema === undefined || schema === 'cron')
    ) {
      const named = args.find((arg) => arg.name?.toLowerCase() === 'command');
      const positional = args.filter((arg) => arg.name === undefined);
      const command = named ?? positional[CRON_COMMAND[name](positional)];
      if (command === undefined) return;
      const sql = stringConst(command.arg);
      if (sql === undefined && !command.arg?.A_Const?.isnull)
        this.add('unknown (pg_cron command is not a constant)', ctx.line);
      else if (sql !== undefined) this.sqlText(sql, ctx.line, ctx.depth + 1);
    }
  }

  doBlock(body, ctx) {
    const option = optionReader(body.args);
    if (!option) return this.add('unknown (repeated DO option)', ctx.line);
    const language = option('language')?.String?.sval ?? 'plpgsql';
    const source = option('as')?.String?.sval;
    if (language.toLowerCase() !== 'plpgsql' || source === undefined)
      return this.add(`unknown (DO LANGUAGE ${language})`, ctx.line);
    // The tag must first occur where it closes the body, also when the body
    // ends with part of it.
    let tag = '$guard$';
    for (let n = 0; `${source}${tag}`.indexOf(tag) !== source.length; n += 1)
      tag = `$guard${n}$`;
    const wrapper = `CREATE FUNCTION pg_temp.guard_do() RETURNS void LANGUAGE plpgsql AS ${tag}${source}${tag}`;
    this.plpgsql(wrapper, this.bodyLine(ctx, source), ctx.depth + 1);
  }

  routine(body, ctx) {
    const option = optionReader(body.options);
    if (!option) return this.add('unknown (repeated routine option)', ctx.line);
    if (body.sql_body) return;
    const language = option('language')?.String?.sval?.toLowerCase();
    const parts = option('as')?.List?.items ?? [];
    const source = parts.length === 1 ? parts[0].String?.sval : undefined;
    if (source === undefined || !['plpgsql', 'sql'].includes(language))
      return this.add(`unknown (LANGUAGE ${language} routine)`, ctx.line);
    const line = this.bodyLine(ctx, source);
    if (language === 'sql') this.sqlText(source, line, ctx.depth + 1);
    else this.plpgsql(ctx.text, line, ctx.depth + 1);
  }

  // The source line of a body: where it appears verbatim, else the statement.
  bodyLine(ctx, source) {
    const index = source ? ctx.text.indexOf(source) : -1;
    return index === -1 ? ctx.line : ctx.line + lineOf(ctx.text, index) - 1;
  }

  plpgsql(source, line, depth) {
    let tree;
    let text = source;
    for (let attempt = 0; !tree; attempt += 1) {
      try {
        tree = parsePlpgsql(text);
      } catch (error) {
        if (!(error instanceof SqlParseError)) throw error;
        const retyped = attempt < MAX_RETYPES && retypeAsRecord(text, error);
        if (!retyped)
          return this.add(`unreadable-body (${error.message})`, line);
        text = retyped;
      }
    }
    const functions = tree.plpgsql_funcs ?? [];
    if (functions.length !== 1)
      return this.add('unreadable-body (no PL/pgSQL routine)', line);
    this.plWalk(functions[0], line, line, depth);
  }

  // `dynamicField` names the field of `node` that holds a query run as text.
  plWalk(node, line, base, depth, dynamicField) {
    if (Array.isArray(node)) {
      for (const item of node) this.plWalk(item, line, base, depth);
      return;
    }
    if (node === null || typeof node !== 'object') return;
    const here =
      typeof node.lineno === 'number' ? base + node.lineno - 1 : line;
    for (const [key, value] of Object.entries(node)) {
      if (key === 'PLpgSQL_expr') this.plExpr(value, here, depth, false);
      else if (key === dynamicField && value?.PLpgSQL_expr)
        this.plExpr(value.PLpgSQL_expr, here, depth, true);
      else this.plWalk(value, here, base, depth, DYNAMIC_SQL[key]);
    }
  }

  plExpr({ query, parseMode }, line, depth, dynamic) {
    if (parseMode === 0 && !dynamic) return this.sqlText(query, line, depth);
    let expression = query;
    if (parseMode >= 3) {
      const target =
        /^\s*(?:"(?:[^"]|"")*"|[^\s:="[\].]+)(?:\s*\.\s*(?:"(?:[^"]|"")*"|[^\s:="[\].]+))*(?:\s*\[[^\]]*\])*\s*:?=/u.exec(
          query
        );
      if (!target)
        return this.add(
          `unreadable-body (assignment ${query.slice(0, 40)})`,
          line
        );
      expression = query.slice(target[0].length);
    }
    const select = `SELECT ${expression}`;
    if (!dynamic) return this.sqlText(select, line, depth);
    let tree;
    try {
      tree = readSql(select);
    } catch (error) {
      if (!(error instanceof SqlScanError)) throw error;
      return this.add(`unreadable-body (${error.message})`, line);
    }
    const value =
      tree.stmts?.[0]?.stmt?.SelectStmt?.targetList?.[0]?.ResTarget?.val;
    const sql = stringConst(value);
    if (sql === undefined)
      return this.add('unknown (EXECUTE of a computed string)', line);
    this.sqlText(sql, line, depth + 1);
  }
}

const MAX_RETYPES = 32;
const UNKNOWN_FIELD =
  /^"([A-Za-z_][A-Za-z0-9_$]*)\.[^"]+" is not a known variable/u;

// The parser has no catalog, so it cannot see the fields of a variable
// declared with a table's row type and rejects assignments to them. Declaring
// that one variable as `record`, whose fields resolve at run time, changes no
// statement: the declaration must follow DECLARE or a `;`, keeps any default,
// and a match outside a DECLARE section no longer parses.
function retypeAsRecord(text, error) {
  const name = UNKNOWN_FIELD.exec(error.message)?.[1];
  if (!name) return false;
  const declaration = new RegExp(
    String.raw`((?:\bdeclare\b|;)\s*)(${name.replaceAll('$', String.raw`\$`)})(\s+)(?!\s|:=|=)(constant\s+)?([^;]*?)(\s*(?:;|:=|\bdefault\b|\bnot\s+null\b))`,
    'iu'
  );
  const match = declaration.exec(text);
  if (!match || /^record$/iu.test(match[5])) return false;
  const [whole, lead, ident, space, constant = ''] = match;
  return (
    text.slice(0, match.index) +
    `${lead}${ident}${space}${constant}record${match[6]}` +
    text.slice(match.index + whole.length)
  );
}

// Strips positions so trees parsed from different offsets compare equal.
function shape(node) {
  return JSON.stringify(node, (key, value) =>
    key === 'location' || key === 'stmt_location' || key === 'stmt_len'
      ? undefined
      : value
  );
}

/**
 * Returns [{ kind, line }] for each statement in `source` that is destructive
 * or of a kind the guard does not admit. Throws SqlScanError when the SQL
 * cannot be read as PostgreSQL and the Supabase CLI would read it.
 */
export function classifyMigrationSql(source) {
  if (!source.trim()) return [];
  const whole = readSql(source);
  const pieces = splitLikeSupabase(source);
  const classifier = new Classifier();
  const sent = [];
  for (const piece of pieces) {
    const line = lineOf(source, piece.offset + leadingTrivia(piece.text));
    let tree;
    try {
      tree = readSql(piece.text);
    } catch (error) {
      if (!(error instanceof SqlScanError)) throw error;
      throw new SqlScanError(
        `the Supabase CLI sends line ${line} as a statement PostgreSQL cannot parse (${error.message})`
      );
    }
    const stmts = tree.stmts ?? [];
    if (stmts.length > 1)
      throw new SqlScanError(
        `the Supabase CLI sends ${stmts.length} statements from line ${line} as one query`
      );
    for (const raw of stmts) {
      sent.push(raw.stmt);
      classifier.walk(raw.stmt, { text: piece.text, line, depth: 0 });
    }
  }
  const read = (whole.stmts ?? []).map((raw) => raw.stmt);
  if (shape(sent) !== shape(read))
    throw new SqlScanError(
      'the Supabase CLI splits this file into statements other than those PostgreSQL reads'
    );
  return classifier.findings.sort((a, b) => a.line - b.line);
}
