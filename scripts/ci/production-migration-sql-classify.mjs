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
  INERT_ALTER_TABLE,
  LEXER_SETTINGS,
  POLICY_ALTER_TABLE,
  ROW_ALTER_TABLE,
} from './production-migration-sql-policy.mjs';
import {
  charOffset,
  dollarQuote,
  leadingTrivia,
  lineOf,
  quotedSafely,
  readSql,
  shape,
  SqlScanError,
  withBody,
} from './production-migration-sql-text.mjs';
import {
  addsCascadingKey,
  attributes,
  constant,
  deleteFilter,
  madeSequences,
  deleteName,
  isSqlRunner,
  madeRoutine,
  movesRunner,
  names,
  optionReader,
  relationRename,
  routineRename,
  settingFinding,
  stringConst,
  tableOf,
} from './production-migration-sql-rules.mjs';
import {
  identifiers,
  INSPECTION,
  jointFindings,
  reshapingSetting,
  reshapingStatement,
  temporary,
} from './production-migration-sql-joint.mjs';
import { newBlock, readsInto } from './production-migration-sql-reads.mjs';
import {
  ESCAPED_CODE,
  readPlpgsql,
} from './production-migration-sql-plpgsql.mjs';
import { splitLikeSupabase } from './supabase-sql-split.mjs';

export { SqlScanError };

const MAX_DEPTH = 8;
// Statements whose SET clause is a routine's own.
const ROUTINE_STATEMENTS = new Set(['AlterFunctionStmt', 'CreateFunctionStmt']);

class Classifier {
  findings = [];
  // Routine and block names that qualify parameters and variables in the
  // body being read.
  variables = new Set();
  // DELETE statements ({ line, table, relation, deferred, alone, block, ...
  // }; see deleteFilter), lines of ALTER TABLE statements that add a
  // cascading foreign key (see addsCascadingKey), new names of renamed
  // routines, names of views made or relations renamed, names of relations
  // made or renamed (with their schemas in `places`), names of CTEs and
  // transition tables, and names of routines made.
  deletes = [];
  cascades = [];
  renames = [];
  views = [];
  relations = [];
  places = [];
  ctes = [];
  routines = [];
  // Every name the file uses, old and new names of renamed columns (see
  // identifiers), and lines of statements that change how constants and
  // operators read (see reshapingSetting).
  names = [];
  fields = [];
  reshapes = [];
  // Routines and prepared statements the file calls as it runs, those a
  // routine body calls ([caller, callee]), routines a trigger may run, and
  // statements that write rows and so may fire triggers ('' for one that
  // runs at once, else the routine whose body holds it).
  calls = [];
  edges = [];
  triggers = [];
  runs = [];
  // Changes to tables ({ kind, table }: 'policy' for its policies or the
  // roles they hold for, 'read' for the rows a read returns, 'write' for
  // what a write returns or runs), the columns the file adds
  // (table.column), and lines of statements that change the role queries
  // run as, or a table's owner, whom its policies skip.
  hooks = [];
  added = [];
  roles = [];
  // Changes of the rows a loop query returns ({ kind, line, deferred,
  // routine }; see loopChanges), routines called by name ({ name, schema,
  // line, at, deferred, routine }), routines made ({ name, schema, key, at }),
  // tables written ({ table, line, at, deferred, routine }), the routines
  // triggers made on a table run ({ table, routine, schema, at }). `at`
  // counts the statements of the file.
  loops = [];
  callees = [];
  defined = [];
  writes = [];
  fires = [];
  at = 0;
  // Set while reading a routine body, which runs when called. `top` is the file
  // statement read, `follows` is set after one but a DELETE, `block` collects
  // what the statement parsed reads (see readsInto), and `reshaped` is set
  // once one changes how constants and operators read.
  deferred = false;
  routine = null;
  block = newBlock();
  reshaped = false;

  // What inspectMigrationSql returns.
  inspection() {
    return Object.fromEntries(INSPECTION.map((key) => [key, this[key]]));
  }

  // Runs `read` with `names` added to the variable qualifiers, in a routine
  // body when `deferred`; `routine` names the routine or prepared statement
  // whose body it is (null for a pg_cron command).
  withVariables(names, read, deferred = this.deferred, routine = this.routine) {
    const saved = [this.variables, this.deferred, this.routine];
    this.variables = new Set([...saved[0], ...names]);
    this.deferred = deferred;
    this.routine = routine;
    try {
      return read();
    } finally {
      [this.variables, this.deferred, this.routine] = saved;
    }
  }

  // A statement on `line` that writes rows of RangeVar `range` (see `runs`).
  write(range, line) {
    const { at, deferred, routine } = this;
    this.writes.push({ table: tableOf(range), line, at, deferred, routine });
    if (!deferred) this.runs.push('');
    else if (this.routine) this.runs.push(this.routine);
  }

  // A call of routine or prepared statement `name`: one the file makes
  // runs at once, or when the routine whose body calls it runs.
  call(name) {
    if (this.deferred) this.edges.push([this.routine, name]);
    else this.calls.push(name);
  }

  add(kind, line) {
    this.findings.push({ kind, line });
  }

  // A statement on `line` that changes how constants and operators read in
  // later files, and in its own file when `local` (see reshapingStatement).
  reshape(line, local = true) {
    this.reshapes.push(line);
    if (local) this.block.reshaped = this.reshaped = true;
  }

  // A change of kind `kind` to RangeVar `range` (see `hooks`).
  hook(kind, range) {
    this.hooks.push({ kind, table: range?.relname?.toLowerCase() });
  }

  // Relation `range` made, or named `name`.
  make(range, name = range?.relname) {
    this.relations.push(name);
    const schema = range ? (range.schemaname ?? '') : '?';
    this.places.push({
      schema: schema.toLowerCase(),
      name: name?.toLowerCase(),
    });
  }

  // What parsed statement `stmt` reads (see readsInto). The fields it
  // selects call routines of a row (see call); a BEGIN ATOMIC routine body
  // is read as the body of its routine (see routineBody).
  read(stmt) {
    readsInto(stmt, this.block);
    if (!stmt.CreateFunctionStmt)
      for (const name of attributes(stmt)) this.call(name);
  }

  // Setting `name` to `value` (see settingFinding).
  addSetting(name, value, line) {
    if (['role', 'session_authorization'].includes(name)) this.roles.push(line);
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
    const saved = this.block;
    for (const raw of tree.stmts ?? []) {
      this.block = newBlock();
      this.read(raw.stmt);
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
    this.block = saved;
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
        for (const name of madeSequences(key, value)) this.make(null, name);
        const reshape = reshapingStatement(key, value, this.deferred);
        if (reshape) this.reshape(ctx.line, reshape === 'local');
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
        this.ctes.push(value?.ctename);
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
    if (temporary(range, read)) this.reshape(ctx.line);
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
          schema: body.relation?.schemaname,
          deferred: this.deferred,
          routine: this.routine,
          alone: !this.follows && this.top?.DeleteStmt === body,
          block: this.block,
          reshaped: this.reshaped,
          ...reads,
        });
        this.write(body.relation, ctx.line);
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
          const action = cmd?.subtype;
          if (['AT_ChangeOwner', 'AT_ForceRowSecurity'].includes(action))
            this.roles.push(ctx.line);
          if (POLICY_ALTER_TABLE.has(action))
            this.hook('policy', body.relation);
          else if (ROW_ALTER_TABLE.has(action))
            this.hook('read', body.relation);
          else if (!INERT_ALTER_TABLE.has(action))
            this.hook('write', body.relation);
          if (cmd?.subtype === 'AT_AddColumn')
            this.added.push(
              `${body.relation?.relname}.${cmd.def?.ColumnDef?.colname}`
            );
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
        this.write(body.relation, ctx.line);
        return;
      case 'ViewStmt':
        this.views.push(body.view?.relname);
        this.make(body.view);
        return;
      case 'CreateStmt':
        this.make(body.relation);
        return;
      case 'CreateTableAsStmt':
        this.make(body.into?.rel);
        return;
      case 'SelectStmt': {
        // SELECT ... INTO makes a table, also from the first branch of a set
        // operation.
        let first = body;
        while (first.larg) first = first.larg;
        if (first.intoClause) this.make(first.intoClause.rel);
        return;
      }
      case 'CreateTrigStmt':
        this.hook('write', body.relation);
        this.fires.push({
          table: tableOf(body.relation),
          routine: names(body.funcname).at(-1),
          schema: names(body.funcname).at(-2),
          at: this.at,
        });
        // A transition table holds the rows the triggering statement changed.
        for (const { TriggerTransition: item } of body.transitionRels ?? [])
          this.ctes.push(item?.name);
        return;
      case 'CreatePolicyStmt':
      case 'AlterPolicyStmt':
        this.hook('policy', body.table);
        return;
      case 'AlterOwnerStmt':
      case 'AlterRoleStmt':
        this.roles.push(ctx.line);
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
          this.reshape(ctx.line);
        return this.addSetting(name, value, ctx.line);
      }
      case 'RenameStmt':
      case 'AlterObjectSchemaStmt':
        if (routineRename(body) !== undefined)
          this.renames.push(routineRename(body));
        if (relationRename(body) !== undefined) {
          this.views.push(relationRename(body));
          this.make(body.relation, relationRename(body));
        }
        if (body.renameType === 'OBJECT_ROLE') this.role(body.newname, ctx);
        if (movesRunner(body))
          this.add(`unknown (${type} of a SQL runner)`, ctx.line);
        return;
      case 'PrepareStmt':
        // EXECUTE runs the statement later, possibly after other files.
        this.withVariables(
          [],
          () => this.walk(body.query, ctx),
          true,
          body.name
        );
        return false;
      case 'ExecuteStmt':
        this.call(body.name);
        return;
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
        this.defined.push(madeRoutine(body, this.top, this.at));
        // A trigger, made or not, may run a trigger routine.
        if (/^(?:event_)?trigger$/u.test(names(body.returnType?.names).at(-1)))
          this.triggers.push(body.funcname?.at(-1)?.String?.sval);
        return this.routineOf(body, ctx);
      case 'AlterFunctionStmt':
        this.routines.push(body.func?.objname?.at(-1)?.String?.sval);
        return;
      default:
        // ROLLBACK undoes statements the guard reads as done.
        if (!ADMITTED.has(type) || `${body.kind}`.includes('ROLLBACK'))
          this.add(`unknown (${type})`, ctx.line);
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
    this.call(name);
    const { at, deferred, routine } = this;
    const { line } = ctx;
    this.callees.push({ name, schema, line, at, deferred, routine });
    const args = (call.args ?? []).map((arg) => arg.NamedArgExpr ?? { arg });
    if (name === 'set_config') {
      const setting = stringConst(args[0]?.arg)?.toLowerCase();
      const value = stringConst(args[1]?.arg);
      if (setting === undefined || LEXER_SETTINGS.has(setting))
        this.add('unknown (set_config needs a plain setting name)', ctx.line);
      else this.addSetting(setting, value, ctx.line);
      if (reshapingSetting(setting, value)) this.reshape(ctx.line);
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
          true,
          null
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
    readPlpgsql(
      this,
      (text) =>
        `CREATE FUNCTION pg_temp.guard_do() RETURNS void LANGUAGE plpgsql AS ${dollarQuote(text)}`,
      source,
      this.bodyLine(ctx, source),
      ctx.depth + 1
    );
  }

  routineOf(body, ctx) {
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
      true,
      body.funcname?.at(-1)?.String?.sval
    );
  }

  routineBody(body, ctx, option) {
    if (body.sql_body) {
      for (const name of attributes(body.sql_body)) this.call(name);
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
      readPlpgsql(
        this,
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
      classifier.at = sent.push(raw.stmt);
      classifier.top = raw.stmt;
      classifier.block = newBlock();
      classifier.read(raw.stmt);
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
export const pendingFindings = (inspections, earlier = () => []) =>
  jointFindings(inspections, earlier).map((joint, i) =>
    [...inspections[i].findings, ...joint].sort((a, b) => a.line - b.line)
  );

/**
 * Returns [{ kind, line }] for each statement in `source`, read as the only
 * pending migration, that is destructive or of a kind the guard does not
 * admit. Throws SqlScanError as inspectMigrationSql does.
 */
export const classifyMigrationSql = (source) =>
  pendingFindings([inspectMigrationSql(source)])[0];
