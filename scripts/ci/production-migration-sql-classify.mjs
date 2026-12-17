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
  ADMITTED_DEFINE,
  ADMITTED_EXTENSIONS,
  CRON_COMMAND,
  DATA_REMOVERS,
  DROP_ANY,
  DROP_DESTRUCTIVE,
  DROP_RESTRICT_ONLY,
  DYNAMIC_SQL,
  LEXER_SETTINGS,
  TRIGGER_VARIABLES,
} from './production-migration-sql-policy.mjs';
import {
  charOffset,
  dollarQuote,
  leadingTrivia,
  lexicalCheck,
  lineOf,
  plDeclarations,
  readSql,
  retypeAsRecord,
  SqlScanError,
  stringAt,
  withBody,
} from './production-migration-sql-text.mjs';
import {
  addsCascadingKey,
  constant,
  deleteFilter,
  madeSequences,
  deleteName,
  isSqlRunner,
  movesRunner,
  names,
  optionReader,
  relationRename,
  routineRename,
  settingFinding,
  soleTarget,
  stringConst,
} from './production-migration-sql-rules.mjs';
import {
  identifiers,
  INSPECTION,
  jointFindings,
  reshapingSetting,
  reshapingStatement,
  temporary,
} from './production-migration-sql-joint.mjs';
import { splitLikeSupabase } from './supabase-sql-split.mjs';

export { SqlScanError };

const MAX_DEPTH = 8;
// Statements whose SET clause is a routine's own.
const ROUTINE_STATEMENTS = new Set(['AlterFunctionStmt', 'CreateFunctionStmt']);

// Code taken from a string: with a backslash, its value depends on
// standard_conforming_strings unless it was dollar-quoted. `location` is the
// string's UTF-8 byte offset in `text` (its AS keyword when `afterAs`).
function quotedSafely(value, text, location, afterAs = false) {
  if (!value.includes('\\')) return true;
  if (!Number.isInteger(location) || location < 0) return false;
  const found = stringAt(text, location, afterAs);
  return found?.dollar === true && found.value === value;
}

// PL/pgSQL reads an assignment as `target := query`, where the query may
// carry FROM and other clauses. With one `:=` or `=` replaced by a comma the
// text is a SELECT list that the parser lexes as PL/pgSQL does, so all of it
// is classified: the first operator after which the text parses with a
// variable reference first is the split. Returns that SELECT, or null.
function assignmentAsSelect(query) {
  for (let i = query.indexOf('='); i !== -1; i = query.indexOf('=', i + 1)) {
    const at = query[i - 1] === ':' ? i - 1 : i;
    const select = `SELECT ${query.slice(0, at)} , ${query.slice(i + 1)}`;
    let tree;
    try {
      tree = readSql(select);
    } catch (error) {
      if (error instanceof SqlScanError) continue;
      throw error;
    }
    const stmts = tree.stmts ?? [];
    const targets = stmts.length === 1 && stmts[0].stmt.SelectStmt?.targetList;
    const first = targets?.[0]?.ResTarget;
    if (
      targets.length >= 2 &&
      first.name === undefined &&
      (first.val?.A_Indirection?.arg ?? first.val)?.ColumnRef
    )
      return select;
  }
  return null;
}

const ESCAPED_CODE = 'unknown (code with a backslash must be dollar-quoted)';

class Classifier {
  findings = [];
  // Routine and block names that qualify parameters and variables in the
  // body being read.
  variables = new Set();
  // DELETE statements ({ line, table, relation, deferred, alone, ... }; see
  // deleteFilter), lines of ALTER TABLE statements that add a cascading
  // foreign key (see addsCascadingKey), new names of renamed routines, names
  // of views made or relations renamed, names of every relation made or
  // renamed (CTEs and transition tables too), and names of routines made.
  deletes = [];
  cascades = [];
  renames = [];
  views = [];
  relations = [];
  routines = [];
  // Every name the file uses, old and new names of renamed columns (see
  // identifiers), and lines of statements that change how constants and
  // operators read (see reshapingSetting).
  names = [];
  fields = [];
  reshapes = [];
  // Set while reading a routine body, which runs when called. `top` is the
  // statement read, and `follows` is set after one other than a DELETE.
  deferred = false;

  // What inspectMigrationSql returns.
  inspection() {
    return Object.fromEntries(INSPECTION.map((key) => [key, this[key]]));
  }

  // Runs `read` with `names` added to the variable qualifiers, in a routine
  // body when `deferred`.
  withVariables(names, read, deferred = this.deferred) {
    const saved = [this.variables, this.deferred];
    this.variables = new Set([...saved[0], ...names]);
    this.deferred = deferred;
    try {
      return read();
    } finally {
      [this.variables, this.deferred] = saved;
    }
  }

  add(kind, line) {
    this.findings.push({ kind, line });
  }

  // Setting `name` to `value` (see settingFinding).
  addSetting(name, value, line) {
    const kind = settingFinding(name, value);
    if (kind) this.add(kind, line);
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
    identifiers(tree, this.names, this.fields);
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
        base: raw.stmt_location ?? 0,
      });
    }
  }

  // `ctx.text` is the statement, starting at UTF-8 byte `ctx.base` of the
  // text node locations count from. `ctx.stmt` is the innermost statement
  // kind; `ctx.view` is set in a view definition and `ctx.atomic` in a
  // BEGIN ATOMIC body. `ctx.outer` is the statement kind around `ctx.stmt`.
  walk(node, ctx) {
    if (Array.isArray(node)) {
      for (const item of node) this.walk(item, ctx);
      return;
    }
    if (node === null || typeof node !== 'object') return;
    for (const [key, value] of Object.entries(node)) {
      let inner = ctx;
      if (/^[A-Z]\w*Stmt$/u.test(key) && value && typeof value === 'object') {
        const view = ctx.view || key === 'ViewStmt';
        inner = { ...ctx, stmt: key, outer: ctx.stmt, view };
        this.relations.push(...madeSequences(key, value));
        if (reshapingStatement(key, value, this.deferred))
          this.reshapes.push(ctx.line);
        if (this.rule(key, value, inner) === false) continue;
      } else if (key === 'FuncCall' || key === 'funccall') {
        // CALL carries an untagged FuncCall.
        this.funcCall(value, ctx);
        this.walk(value.args, ctx);
        this.walk(value.agg_filter, ctx);
        this.walk(value.over, ctx);
        this.walk(value.agg_order, ctx);
        continue;
      } else if (key === 'setstmt') {
        // ALTER ROLE/DATABASE ... SET carries an untagged VariableSetStmt.
        this.rule('VariableSetStmt', value, ctx);
      } else if (typeof value?.rolename === 'string') {
        // A RoleSpec, tagged or held in a typed field such as `newowner`.
        this.role(value.rolename, ctx);
      } else if (key === 'CommonTableExpr') {
        this.relations.push(value?.ctename);
      } else if (typeof value?.relname === 'string') {
        // A RangeVar, tagged or held in a typed field such as `relation`,
        // `table`, `view` or `rel`.
        this.relation(value, ctx);
      } else if (
        key === 'String' &&
        value?.sval?.toLowerCase() === 'set_config'
      ) {
        this.add('unknown (set_config named outside a call)', ctx.line);
      }
      this.walk(value, inner);
    }
  }

  // A routine owned by a role, or a session in it, reads `$user` in the
  // default search_path as that role's name.
  role(name, ctx) {
    if (settingFinding('role', name))
      this.add(settingFinding('role', name), ctx.line);
  }

  relation(range, ctx) {
    const name = range?.relname?.toLowerCase();
    const read = ctx.stmt === 'SelectStmt' && !ctx.view;
    if (temporary(range, read)) this.reshapes.push(ctx.line);
    // Writing pg_settings sets a setting, as set_config does.
    if (name === 'pg_settings' && !read)
      this.add('unknown (pg_settings outside a read)', ctx.line);
    // pg_cron runs the commands stored in its tables (its run log aside):
    // only plain reads.
    if (
      range?.schemaname?.toLowerCase() === 'cron' &&
      name !== 'job_run_details' &&
      !read
    )
      this.add(`unknown (cron.${name} outside a read)`, ctx.line);
  }

  // Returns false when the statement's children need no generic walk.
  rule(type, body, ctx) {
    switch (type) {
      case 'TruncateStmt':
        this.add('truncate', ctx.line);
        return;
      case 'DeleteStmt': {
        const { filters, ...reads } = deleteFilter(body, this.variables);
        this.deletes.push({
          line: ctx.line,
          table: deleteName(body),
          relation: body.relation?.relname,
          deferred: this.deferred,
          alone: !this.follows && this.top?.DeleteStmt === body,
          ...reads,
        });
        if (!filters) this.add('delete-all', ctx.line);
        return;
      }
      case 'DropStmt':
        return this.drop(body, ctx);
      case 'AlterTableStmt':
        // A foreign key that deletes or nulls rows when its parent row goes
        // turns any DELETE of that parent into a change of this table.
        if (addsCascadingKey(body.cmds)) this.cascades.push(ctx.line);
        for (const { AlterTableCmd: cmd } of body.cmds ?? []) {
          // CASCADE also drops dependent views, and columns of their type.
          if (cmd?.behavior === 'DROP_CASCADE')
            this.add(`drop-cascade (ALTER TABLE ${cmd.subtype})`, ctx.line);
          else if (cmd?.subtype === 'AT_DropColumn')
            this.add('drop-column', ctx.line);
          // A type change converts every stored value and can lose
          // precision, range or content, whatever its USING expression.
          else if (cmd?.subtype === 'AT_AlterColumnType')
            this.add('alter-column-type', ctx.line);
          else if (!ADMITTED_ALTER_TABLE.has(cmd?.subtype))
            this.add(`unknown (ALTER TABLE ${cmd?.subtype})`, ctx.line);
        }
        return;
      case 'InsertStmt':
      case 'UpdateStmt':
        return;
      case 'ViewStmt':
        this.views.push(body.view?.relname);
        this.relations.push(body.view?.relname);
        return;
      case 'CreateStmt':
        this.relations.push(body.relation?.relname);
        return;
      case 'CreateTableAsStmt':
        this.relations.push(body.into?.rel?.relname);
        return;
      case 'SelectStmt': {
        // SELECT ... INTO makes a table, also from the first branch of a set
        // operation.
        let first = body;
        while (first.larg) first = first.larg;
        if (first.intoClause)
          this.relations.push(first.intoClause.rel?.relname);
        return;
      }
      case 'CreateTrigStmt':
        // A transition table holds the rows the triggering statement changed.
        for (const { TriggerTransition: item } of body.transitionRels ?? [])
          this.relations.push(item?.name);
        return;
      case 'CreateRoleStmt':
        return this.role(body.role, ctx);
      case 'VariableSetStmt': {
        const name = body.name?.toLowerCase();
        // RESET ALL restores every setting, the lexer's included.
        if (body.kind === 'VAR_RESET_ALL')
          return this.add('unknown (RESET ALL)', ctx.line);
        if (LEXER_SETTINGS.has(name))
          return this.add(`unknown (SET ${body.name})`, ctx.line);
        const values = (body.args ?? []).map(stringConst);
        let value = null;
        if (body.kind === 'VAR_SET_CURRENT') value = undefined;
        else if (body.kind === 'VAR_SET_VALUE')
          value = values.includes(undefined) ? undefined : values.join(',');
        // A routine's own SET clause holds in the routines it calls too. An
        // argument with a comma or space is a quoted name.
        const plain = values.every((item) => !/[,\s]/u.test(item ?? ','));
        const clause = ROUTINE_STATEMENTS.has(ctx.outer) && !ctx.atomic;
        if (reshapingSetting(name, plain ? value : undefined, clause))
          this.reshapes.push(ctx.line);
        return this.addSetting(name, value, ctx.line);
      }
      case 'RenameStmt':
      case 'AlterObjectSchemaStmt':
        if (routineRename(body) !== undefined)
          this.renames.push(routineRename(body));
        if (relationRename(body) !== undefined) {
          this.views.push(relationRename(body));
          this.relations.push(relationRename(body));
        }
        if (body.renameType === 'OBJECT_ROLE') this.role(body.newname, ctx);
        if (movesRunner(body))
          this.add(`unknown (${type} of a SQL runner)`, ctx.line);
        return;
      case 'PrepareStmt':
        // EXECUTE runs the statement later, possibly after other files.
        this.withVariables([], () => this.walk(body.query, ctx), true);
        return false;
      case 'CreateExtensionStmt': {
        const cascade = (body.options ?? []).some(
          (option) => option.DefElem?.defname === 'cascade'
        );
        if (cascade || !ADMITTED_EXTENSIONS.has(body.extname))
          this.add(`unknown (CREATE EXTENSION ${body.extname})`, ctx.line);
        return;
      }
      case 'RefreshMatViewStmt':
        if (body.skipData)
          this.add('unknown (REFRESH ... WITH NO DATA)', ctx.line);
        return;
      case 'CreateRangeStmt':
        // A range's canonical and subtype_diff functions run unnamed.
        if (
          (body.params ?? []).some((param) =>
            ['canonical', 'subtype_diff'].includes(param.DefElem?.defname)
          )
        )
          this.add('unknown (range type function)', ctx.line);
        return;
      case 'VacuumStmt':
        if (body.is_vacuumcmd) this.add('unknown (VACUUM)', ctx.line);
        return;
      case 'DefineStmt':
        if (!ADMITTED_DEFINE.has(body.kind))
          this.add(`unknown (DEFINE ${body.kind})`, ctx.line);
        return;
      case 'DoStmt':
        this.doBlock(body, ctx);
        return false;
      case 'CreateFunctionStmt':
        this.routines.push(body.funcname?.at(-1)?.String?.sval);
        return this.routine(body, ctx);
      case 'AlterFunctionStmt':
        this.routines.push(body.func?.objname?.at(-1)?.String?.sval);
        return;
      default:
        if (!ADMITTED.has(type)) this.add(`unknown (${type})`, ctx.line);
    }
  }

  drop(body, ctx) {
    const kind = body.removeType;
    if (DROP_DESTRUCTIVE[kind]) this.add(DROP_DESTRUCTIVE[kind], ctx.line);
    else if (!DROP_RESTRICT_ONLY.has(kind) && !DROP_ANY.has(kind))
      this.add(`unknown (DROP ${kind})`, ctx.line);
    else if (body.behavior === 'DROP_CASCADE')
      this.add(`drop-cascade (${kind})`, ctx.line);
    return false;
  }

  funcCall(call, ctx) {
    const [name, schema] = names(call.funcname).reverse();
    const args = (call.args ?? []).map((arg) => arg.NamedArgExpr ?? { arg });
    if (name === 'set_config') {
      const setting = stringConst(args[0]?.arg)?.toLowerCase();
      const value = stringConst(args[1]?.arg);
      if (setting === undefined || LEXER_SETTINGS.has(setting))
        this.add('unknown (set_config needs a plain setting name)', ctx.line);
      else this.addSetting(setting, value, ctx.line);
      if (reshapingSetting(setting, value)) this.reshapes.push(ctx.line);
    } else if (isSqlRunner(name, schema)) {
      this.add(`unknown (${name} runs SQL text)`, ctx.line);
    } else if (DATA_REMOVERS.has(name)) {
      this.add(`unknown (${name} changes stored data)`, ctx.line);
    } else if (
      Object.hasOwn(CRON_COMMAND, name) &&
      (schema === undefined || schema === 'cron')
    ) {
      const named = args.find((arg) => arg.name?.toLowerCase() === 'command');
      const positional = args.filter((arg) => arg.name === undefined);
      const command = named ?? positional[CRON_COMMAND[name](positional)];
      if (command === undefined) return;
      const sql = stringConst(command.arg);
      const location = constant(command.arg)?.location - ctx.base;
      if (sql === undefined && !constant(command.arg)?.isnull)
        this.add('unknown (pg_cron command is not a constant)', ctx.line);
      else if (sql !== undefined && !quotedSafely(sql, ctx.text, location))
        this.add(ESCAPED_CODE, ctx.line);
      // pg_cron runs the command later, after any pending file.
      else if (sql !== undefined)
        this.withVariables(
          [],
          () => this.sqlText(sql, ctx.line, ctx.depth + 1),
          true
        );
    }
  }

  doBlock(body, ctx) {
    const option = optionReader(body.args);
    if (!option) return this.add('unknown (repeated DO option)', ctx.line);
    const language = option('language').arg?.String?.sval ?? 'plpgsql';
    const source = option('as').arg?.String?.sval;
    if (language.toLowerCase() !== 'plpgsql' || source === undefined)
      return this.add(`unknown (DO LANGUAGE ${language})`, ctx.line);
    const location = option('as').location - ctx.base;
    if (!quotedSafely(source, ctx.text, location))
      return this.add(ESCAPED_CODE, ctx.line);
    this.plpgsql(
      (text) =>
        `CREATE FUNCTION pg_temp.guard_do() RETURNS void LANGUAGE plpgsql AS ${dollarQuote(text)}`,
      source,
      this.bodyLine(ctx, source),
      ctx.depth + 1
    );
  }

  routine(body, ctx) {
    if (ctx.atomic)
      return this.add('unknown (routine inside a BEGIN ATOMIC body)', ctx.line);
    const option = optionReader(body.options);
    if (!option) return this.add('unknown (repeated routine option)', ctx.line);
    // The routine's name qualifies its parameters in the body.
    const qualifiers = [
      body.funcname?.at(-1)?.String?.sval,
      ...(body.parameters ?? []).map((p) => p.FunctionParameter?.name),
    ].filter((name) => typeof name === 'string');
    return this.withVariables(
      qualifiers,
      () => this.routineBody(body, ctx, option),
      true
    );
  }

  routineBody(body, ctx, option) {
    if (body.sql_body) {
      for (const [key, value] of Object.entries(body))
        this.walk(value, key === 'sql_body' ? { ...ctx, atomic: true } : ctx);
      return false;
    }
    const language = option('language').arg?.String?.sval?.toLowerCase();
    const parts = option('as').arg?.List?.items ?? [];
    const source = parts.length === 1 ? parts[0].String?.sval : undefined;
    if (source === undefined || !['plpgsql', 'sql'].includes(language))
      return this.add(`unknown (LANGUAGE ${language} routine)`, ctx.line);
    const location = option('as').location - ctx.base;
    if (!quotedSafely(source, ctx.text, location, true))
      return this.add(ESCAPED_CODE, ctx.line);
    const line = this.bodyLine(ctx, source);
    if (language === 'sql') this.sqlText(source, line, ctx.depth + 1);
    else
      this.plpgsql(
        (text) => withBody(ctx.text, location, source, text),
        source,
        line,
        ctx.depth + 1
      );
  }

  // The source line of a body: where it appears verbatim, else the statement.
  bodyLine(ctx, source) {
    const index = source ? ctx.text.indexOf(source) : -1;
    return index === -1 ? ctx.line : ctx.line + lineOf(ctx.text, index) - 1;
  }

  // Compiles the PL/pgSQL body `source` inside the routine text that
  // `routineText` builds around a body.
  plpgsql(routineText, source, line, depth) {
    let body = source;
    let tree;
    try {
      lexicalCheck(source);
      for (let attempt = 0; !tree; attempt += 1) {
        const text = routineText(body);
        if (text === null)
          return this.add('unreadable-body (routine body not found)', line);
        try {
          tree = parsePlpgsql(text);
        } catch (error) {
          if (!(error instanceof SqlParseError)) throw error;
          const next =
            attempt < MAX_RETYPES && retypeAsRecord(body, error.message);
          if (!next)
            return this.add(`unreadable-body (${error.message})`, line);
          body = next;
        }
      }
    } catch (error) {
      if (!(error instanceof SqlScanError)) throw error;
      return this.add(`unreadable-body (${error.message})`, line);
    }
    const functions = tree.plpgsql_funcs ?? [];
    if (functions.length !== 1)
      return this.add('unreadable-body (no PL/pgSQL routine)', line);
    // ALIAS declarations and record initializers are read from the text.
    let declared;
    try {
      declared = plDeclarations(body, functions[0]);
    } catch (error) {
      if (!(error instanceof SqlScanError)) throw error;
      declared = error.message;
    }
    if (typeof declared === 'string')
      return this.add(`unreadable-body (${declared})`, line);
    const { aliases, records } = declared;
    // Block labels and variables (NEW, OLD and TG_ too) qualify values.
    const labels = [];
    JSON.stringify(functions[0], (field, value) => {
      if (['label', 'refname'].includes(field) && typeof value === 'string')
        labels.push(value);
      return value;
    });
    this.withVariables([...labels, ...aliases, ...TRIGGER_VARIABLES], () => {
      for (const { initializer, line: at } of records)
        if (initializer !== null)
          this.sqlText(`SELECT ${initializer}`, line + at - 1, depth);
      this.plWalk(functions[0], line, line, depth);
    });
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
      const select = assignmentAsSelect(query);
      if (select) return this.sqlText(select, line, depth);
      return this.add(
        `unreadable-body (assignment ${query.slice(0, 40)})`,
        line
      );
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
    const target = soleTarget(tree);
    const sql = stringConst(target);
    if (sql === undefined)
      return this.add('unknown (EXECUTE of a computed string)', line);
    if (!quotedSafely(sql, select, constant(target)?.location))
      return this.add(ESCAPED_CODE, line);
    this.sqlText(sql, line, depth + 1);
  }
}

const MAX_RETYPES = 32;

// Strips positions so trees parsed from different offsets compare equal.
function shape(node) {
  return JSON.stringify(node, (key, value) =>
    key === 'location' || key === 'stmt_location' || key === 'stmt_len'
      ? undefined
      : value
  );
}

/**
 * Reads one migration file: { findings, deletes, cascades, renames, views,
 * relations, routines }, where
 * findings are [{ kind, line }] for each statement in `source` that is
 * destructive or of a kind the guard does not admit, and the rest feed
 * jointFindings. Throws SqlScanError when the SQL cannot be read as
 * PostgreSQL and the Supabase CLI would read it.
 */
export function inspectMigrationSql(source) {
  if (!source.trim()) return new Classifier().inspection();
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
    identifiers(tree, classifier.names, classifier.fields);
    for (const raw of stmts) {
      sent.push(raw.stmt);
      classifier.top = raw.stmt;
      classifier.walk(raw.stmt, { text: piece.text, line, depth: 0, base: 0 });
      classifier.follows ||= !raw.stmt.DeleteStmt;
    }
  }
  const read = (whole.stmts ?? []).map((raw) => raw.stmt);
  if (shape(sent) !== shape(read))
    throw new SqlScanError(
      'the Supabase CLI splits this file into statements other than those PostgreSQL reads'
    );
  return classifier.inspection();
}

/**
 * The findings of pending migrations read together: for each of
 * `inspections` (see inspectMigrationSql), its own and joint findings.
 */
export const pendingFindings = (inspections) =>
  jointFindings(inspections).map((joint, i) =>
    [...inspections[i].findings, ...joint].sort((a, b) => a.line - b.line)
  );

/**
 * Returns [{ kind, line }] for each statement in `source`, read as the only
 * pending migration, that is destructive or of a kind the guard does not
 * admit. Throws SqlScanError as inspectMigrationSql does.
 */
export const classifyMigrationSql = (source) =>
  pendingFindings([inspectMigrationSql(source)])[0];
