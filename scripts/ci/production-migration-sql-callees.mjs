// What routines that pending migration SQL runs as it applies may do, for
// the production migration guard. Which definition of a routine PostgreSQL
// runs depends on the order files apply in, its argument types, the
// search_path and renames, so the guard does not work it out: it reads every
// definition of the name, in any migration, pending or applied, for any
// types and in any schema, and refuses when one of them deletes, truncates
// or updates the rows a loop query returns (see
// production-migration-sql-loops.mjs), holds anything else a pending
// migration may not, such as SQL text built as it runs, or cannot be found
// or read.
//
// What a routine altered outside the migrations now holds is not known, nor
// what one that an applied migration rewrote without naming it does, such as
// each routine whose text holds a table's name. Nor are the routines known
// that a trigger, default, policy or view already in place runs.
import { createHash } from 'node:crypto';
import { inspectMigrationSql } from './production-migration-sql-classify.mjs';
import { TRUSTED_ROUTINES } from './production-migration-sql-exceptions.mjs';
import { calledRoutines } from './production-migration-sql-joint.mjs';
import {
  BUILT_IN_ROUTINES,
  PROVIDED_SCHEMAS,
} from './production-migration-sql-policy.mjs';
import { names } from './production-migration-sql-rules.mjs';
import { readSql, SqlScanError } from './production-migration-sql-text.mjs';
import { splitLikeSupabase } from './supabase-sql-split.mjs';

const SPACE = String.raw`(?:\s|--[^\n]*\n|/\*.*?\*/)`;
const NAME = String.raw`(?:"[^"]+"|[^\s".(;/-]+)`;
const DEFINITION = new RegExp(
  String.raw`\bcreate${SPACE}+(?:or${SPACE}+replace${SPACE}+)?(?:function|procedure)${SPACE}+(?:${NAME}${SPACE}*\.${SPACE}*)?(${NAME})`,
  'gisu'
);
// A rename, after which another routine answers to the name.
const RENAMED = new RegExp(
  String.raw`\balter${SPACE}+(?:function|procedure|routine)\b[^;]*?\brename${SPACE}+to${SPACE}+(${NAME})`,
  'gisu'
);

// SQL that may redefine routines in text it builds as it runs: a statement that
// runs text, creates, renames or rebuilds, and mentions routines. Each routine
// that a string in its file names is then one it may redefine, with or
// without argument types: 'public.f(uuid)' or proname = 'f'.
const CHANGES =
  /\b(?:create|rename|pg_get_functiondef|pg_get_function_sqlbody|prosqlbody|prosrc|routine_definition)\b/iu;
const ROUTINE =
  /\b(?:functions?|procedures?|routines?|pg_proc|pg_get_functiondef|pg_get_function_sqlbody|prosqlbody|prosrc|routine_definition)\b/iu;
const RUNS_TEXT = /\bexecute\b(?!\s+(?:on|function|procedure)\b)/iu;
const COMMENT_LINE = /^[ \t]*--.*$/gmu;
// 'EXECUTE' as the privilege that a condition compares or a check asks for,
// which runs no text. It counts anywhere else, also joined to another string
// or assigned.
const PRIVILEGE =
  /(\bprivilege_type\s*=\s*)'execute'(?=\s*(?:\)|(?:and|or)\b))|(\bhas_function_privilege\s*\((?:[^()']|'[^']*')*,\s*)'execute'(?=\s*\))/giu;
const OWN_NAME = new RegExp(
  String.raw`^(?:${SPACE})*create${SPACE}+(?:or${SPACE}+replace${SPACE}+)?(?:function|procedure)\b`,
  'isu'
);
const STRING_END = /'|\$\w*\$/u;
// Between the parts of a string: 'a' || 'b', or 'a' and 'b' on two lines.
const JOINED = /'(?:\s*\|\|\s*|\s*\n\s*)'/gu;
// SQL that may hold code in a string, EXECUTE or a pg_cron command, or a name
// spelled with escapes.
const RUNS_STRING = /\b(?:execute|cron)\b|\bu&"/iu;
// A string that is a routine's name, with or without its arguments and
// RETURNS, as the end of a CREATE holds, or a name after RENAME TO.
const NAMED = new RegExp(
  String.raw`(?:(?:'|\$\w*\$)\s*|\brename\s+to\s+)(?:${NAME}\.)?("[^"]+"|[\p{L}_][\p{L}\p{N}_]*)\s*(?:\([^()']*(?:\)(?:\s*returns\b)?)?\s*)?(?=['$]|(?<=\breturns\s*))`,
  'giu'
);
// A name after FUNCTION in a statement that is not read as one here, such as
// CREATE %s FUNCTION f, other than in GRANT ... ON, ALTER, DROP or a trigger.
const AFTER_KIND = new RegExp(
  String.raw`(?<!\b(?:on|drop|alter|replace|create|execute)\s+)\b(?:function|procedure|routine)\s+(?:${NAME}\.)?("[^"]+"|[\p{L}_][\p{L}\p{N}_]*)\s*\(`,
  'giu'
);

const readable = (read) => {
  try {
    return read();
  } catch (error) {
    if (!(error instanceof SqlScanError)) throw error;
    return null;
  }
};

// What Supabase provides in its auth schema, which migrations cannot redefine
// there. Strings often hold these words.
const AUTH_ROUTINES = new Set(['email', 'jwt', 'role', 'uid']);

const DELETE = 'a DELETE';
const RUN_DELETE =
  'stored-delete (DELETE in a routine or prepared statement these migrations run)';

// What the routine bodies `inspection` read hold that the guard refuses in one
// that runs.
const held = ({ findings, loops, deletes }) => [
  ...[...findings, ...loops].map(({ kind }) => kind),
  ...deletes.map(() => DELETE),
];

const sha256 = (text) => createHash('sha256').update(text).digest('hex');
const trusted = new Set(TRUSTED_ROUTINES.map((item) => item.sha256));

// What file `file` holds of routines, by lowercased name: `made`, the text of
// each statement that defines one, and `counts`, how many definitions and
// renames it holds, also in code strings and comments, and `rebuilt`, the
// names it may redefine in text it builds (see CHANGES). The text finds
// those in strings built as they run, and the parser those that an escape or
// a literal in parts spells.
const routinesOf = new WeakMap();
function routines(file) {
  if (routinesOf.has(file)) return routinesOf.get(file);
  const made = new Map();
  const counts = new Map();
  // Set when a statement may redefine routines in text it builds.
  let builds = false;
  const rebuilds = (text) => {
    const code = text
      .replaceAll(COMMENT_LINE, '')
      .replaceAll(PRIVILEGE, "$1$2''");
    return [RUNS_TEXT, CHANGES, ROUTINE].every((part) => part.test(code));
  };
  for (const { text } of splitLikeSupabase(file.source)) {
    // A CREATE FUNCTION names itself before its body.
    builds ||= rebuilds(text.replace(OWN_NAME, ''));
    if (!/\b(?:function|procedure)\b/iu.test(text)) continue;
    const body = readable(() => readSql(text))?.stmts?.[0]?.stmt
      .CreateFunctionStmt;
    if (!body) continue;
    const name = names(body.funcname).at(-1);
    made.set(name, [...(made.get(name) ?? []), text]);
  }
  const count = (name) => counts.set(name, (counts.get(name) ?? 0) + 1);
  const source = file.source.replaceAll(JOINED, '');
  for (const text of [DEFINITION, RENAMED])
    for (const [, name] of source.matchAll(text)) {
      const key = name.replaceAll('"', '').toLowerCase();
      count(key);
      // The name may end where the string that holds it does.
      const [start] = key.split(STRING_END);
      if (start && start !== key) count(start);
    }
  if (RUNS_STRING.test(file.source)) {
    const { defined, renames } = readable(() =>
      inspectMigrationSql(file.source)
    ) ?? { defined: [], renames: [] };
    const parsed = Map.groupBy([...defined, ...renames], (name) =>
      name.toLowerCase()
    );
    for (const [name, { length }] of parsed)
      counts.set(name, Math.max(length, counts.get(name) ?? 0));
  }
  const rebuilt = new Set();
  if (builds)
    for (const text of [NAMED, AFTER_KIND])
      for (const [, name] of file.source.matchAll(text))
        rebuilt.add(name.replaceAll('"', '').toLowerCase());
  routinesOf.set(file, { made, counts, rebuilt });
  return routinesOf.get(file);
}

// Looks routines up in the migration files `load` returns, as
// [{ path, source }]: for a lowercased name, every definition of it, as
// [{ file, inspection, trusted }] (see TRUSTED_ROUTINES), where `inspection`
// is null when the body cannot be read, and one such for each file that makes
// one where the guard does not read it, such as in a DO block, or gives a
// routine that name. A name that only a string gives (`rebuilt`) counts when the
// call has a `schema`: others are mostly columns. `files` on the result returns what
// `load` does, once.
export function earlierRoutines(load) {
  let files;
  const all = () => (files ??= load());
  const cache = new Map();
  const find = (name, schema) => {
    const key = `${schema ? '.' : ''}${name}`;
    if (cache.has(key)) return cache.get(key);
    const known = all().some((file) => {
      const { counts, rebuilt } = routines(file);
      return (
        counts.has(name) ||
        (schema &&
          rebuilt.has(name) &&
          !BUILT_IN_ROUTINES.has(name) &&
          !AUTH_ROUTINES.has(name))
      );
    });
    const found = (known ? files : []).flatMap((file) => {
      const { made, counts, rebuilt } = routines(file);
      const read = (made.get(name) ?? []).map((text) => ({
        file: file.path,
        trusted: trusted.has(sha256(text.trim())),
        inspection: readable(() => inspectMigrationSql(text)),
      }));
      if ((counts.get(name) ?? 0) > read.length || rebuilt.has(name))
        read.push({ file: file.path, inspection: null });
      return read;
    });
    cache.set(key, found);
    return found;
  };
  return Object.assign(find, { files: all });
}

/**
 * What the routines that pending migrations run as they apply may do, for
 * each of `inspections` (see inspectMigrationSql): { findings, notices },
 * lists of [{ kind, line }] on the line of the call, or of the write that
 * fires a trigger the pending files make. `earlier` finds applied definitions
 * (see earlierRoutines). A finding is a routine, or one it calls in turn,
 * that may do what the head of this file lists, or that has a schema but no
 * definition. A pending routine has the findings of its own file, unless
 * that file is in `reviewed`: then its callers in others have them.
 *
 * Notices are such a routine that a pg_cron command runs, on its schedule;
 * that runs by a trigger the pending files make on a table they do not write
 * by name while they write another (a write of a view, partition or
 * referenced table may fire it); or that is a trigger routine a trigger in
 * place may run. So is one named without a schema that has no definition and
 * is not known to be built in.
 */
export function calleeFindings(inspections, earlier, reviewed = []) {
  const called = calledRoutines(inspections, earlier, true);
  // The pending files that give a routine each name.
  const renamed = new Map();
  for (const { file, renames } of inspections)
    for (const to of renames.map((name) => name.toLowerCase()))
      renamed.set(to, [...(renamed.get(to) ?? []), file]);
  const made = new Set(inspections.flatMap(({ defined }) => defined));
  // A pg_cron command, which no routine holds.
  const scheduled = ({ deferred, routine }) => deferred && !routine;
  const runs = (record) =>
    !record.deferred ||
    scheduled(record) ||
    called.has(record.routine.toLowerCase());
  const writing =
    inspections.some(({ writes }) => writes.some(runs)) ||
    [...called].some((name) =>
      earlier(name).some(({ inspection }) => inspection?.writes.length > 0)
    );
  const within = (name) => (item) => item.routine?.toLowerCase() === name;
  // The routines that the triggers pending files make on `table` run.
  const triggered = (table) =>
    inspections
      .flatMap(({ fires }) => fires)
      .filter((fire) => fire.table === table)
      .map(({ routine, schema }) => ({ name: routine, schema }));
  // Adds to `root.found` why the guard refuses a run of `call` from file
  // `root.item`, and to `root.unknown` what it only prints.
  const visit = (call, root) => {
    const { seen, found, unknown } = root;
    const { name, schema, field } = call;
    const label = [schema, name].filter(Boolean).join('.');
    if (seen.has(label)) return;
    seen.add(label);
    const applied = earlier(name, schema);
    if (renamed.has(name))
      found.add(
        `runs ${label}, a name pending ${renamed.get(name).join(' and ')} gives a routine`
      );
    if (applied.length === 0 && !made.has(name) && !renamed.has(name)) {
      const missing = `runs ${label}, which no migration defines`;
      if (field || BUILT_IN_ROUTINES.has(name)) return;
      if (!schema) unknown.add(missing);
      else if (!PROVIDED_SCHEMAS.has(schema)) found.add(missing);
      return;
    }
    // The files of the applied definitions that give each reason to refuse.
    const reasons = new Map();
    const refuse = (reason, file) =>
      reasons.set(reason, [...(reasons.get(reason) ?? []), file]);
    for (const { file, inspection, trusted } of applied) {
      if (!inspection) {
        refuse('makes or renames in a way the guard cannot read', file);
        continue;
      }
      for (const kind of trusted ? [] : new Set(held(inspection)))
        refuse(`defines with: ${kind}`, file);
      // A call that no body holds is the default of a parameter.
      for (const next of inspection.callees) visit(next, root);
      for (const { table } of inspection.writes)
        for (const next of triggered(table)) visit(next, root);
    }
    for (const [reason, [first, ...more]] of reasons) {
      const others = more.length > 0 ? ` (and ${more.length} more)` : '';
      const file = first.split('/').at(-1);
      found.add(`runs ${label}, which ${file}${others} ${reason}`);
    }
    for (const item of inspections) {
      const inside = (list) => list.filter(within(name));
      if (!called.has(name) || (reviewed.includes(item) && item !== root.item))
        for (const kind of held({
          findings: inside(item.findings),
          loops: inside(item.loops),
          deletes: inside(item.deletes),
        }))
          found.add(
            `runs ${label}, which pending ${item.file} defines with: ${kind}`
          );
      for (const next of inside(item.callees)) visit(next, root);
      for (const { table } of inside(item.writes))
        for (const next of triggered(table)) visit(next, root);
    }
  };
  return inspections.map((item) => {
    const { callees, deletes, fires, loops, writes } = item;
    const findings = new Map();
    const notices = new Map();
    const add = (list, kind, line) => {
      if (!list.has(kind)) list.set(kind, { kind, line });
    };
    for (const record of deletes)
      if (record.routine && runs(record))
        add(findings, RUN_DELETE, record.line);
    const trace = (call) => {
      const root = {
        item,
        seen: new Set(),
        found: new Set(),
        unknown: new Set(),
      };
      visit(call, root);
      return root;
    };
    for (const { table, routine: name, schema, line } of fires)
      if (writing && !called.has(name))
        for (const kind of trace({ name, schema }).found)
          add(notices, `makes a trigger on ${table} that ${kind}`, line);
    // Trigger routines the file defines, which a trigger in place may run.
    for (const name of writing ? item.triggers : []) {
      const key = name.toLowerCase();
      if (called.has(key) || fires.some(({ routine }) => routine === key))
        continue;
      const { line } = [...deletes, ...loops, ...item.findings].find(
        within(key)
      ) ?? { line: 1 };
      for (const kind of trace({ name: key }).found)
        add(
          notices,
          `defines a trigger routine, which a trigger in place may run: ${kind}`,
          line
        );
    }
    const schedules = (kind) => `schedules with pg_cron: ${kind}`;
    for (const { kind, line } of [
      ...loops,
      ...deletes.map((item) => ({ ...item, kind: DELETE })),
    ].filter(scheduled))
      add(notices, schedules(kind), line);
    for (const [call, from] of [
      ...callees.filter(runs).map((record) => [record, record]),
      ...writes
        .filter(runs)
        .flatMap((write) =>
          triggered(write.table).map((next) => [next, write])
        ),
    ]) {
      const { found, unknown } = trace(call);
      for (const kind of found)
        if (scheduled(from)) add(notices, schedules(kind), from.line);
        else add(findings, kind, from.line);
      for (const kind of unknown) add(notices, kind, from.line);
    }
    return { findings: [...findings.values()], notices: [...notices.values()] };
  });
}
