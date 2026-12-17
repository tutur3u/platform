// Routines that pending migration SQL calls as it applies but does not
// define, for the production migration guard. Such a routine may hold a loop
// over a query whose rows it changes (see production-migration-sql-loops.mjs),
// which its call runs at once. Its body is read from the latest earlier
// migration file that defines it.
//
// What a routine altered outside the migrations, or by a statement other
// than CREATE FUNCTION or PROCEDURE, now holds is not known, nor are routines
// that a trigger already in place or a field selection (`row.f`) runs.
import { inspectMigrationSql } from './production-migration-sql-classify.mjs';
import { calledRoutines } from './production-migration-sql-joint.mjs';
import { names } from './production-migration-sql-rules.mjs';
import { readSql, SqlScanError } from './production-migration-sql-text.mjs';
import { splitLikeSupabase } from './supabase-sql-split.mjs';

const SPACE = String.raw`(?:\s|--[^\n]*\n|/\*.*?\*/)`;
const NAME = String.raw`(?:"[^"]+"|[^\s".(;]+)`;
const DEFINITION = new RegExp(
  String.raw`\b(?:function|procedure)${SPACE}+(?:${NAME}${SPACE}*\.${SPACE}*)?(${NAME})`,
  'gisu'
);
// A body the classifier could not read, or of another language.
const UNREAD = /^(?:unreadable-body|unknown \(LANGUAGE)/u;

// Schemas whose routines PostgreSQL or Supabase installs, which no migration
// defines.
const PROVIDED =
  /^(?:pg_catalog|information_schema|audit|auth|cron|extensions|net|realtime|storage|vault)$/u;

const readable = (read) => {
  try {
    return read();
  } catch (error) {
    if (!(error instanceof SqlScanError)) throw error;
    return null;
  }
};

// Whether `file` may define a routine of lowercased name `name`, read from
// its text: definitionsIn decides by parsing.
const named = new WeakMap();
function mayDefine(file, name) {
  if (!named.has(file))
    named.set(
      file,
      new Set(
        [...file.source.matchAll(DEFINITION)].map(([, found]) =>
          found.replaceAll('"', '').toLowerCase()
        )
      )
    );
  return named.get(file).has(name);
}

// The definitions of routines named `name` in `file`, in order:
// [{ schema, key, file, inspection }], where `key` names the schema and the
// input types, and `inspection` is null when the body cannot be read.
function definitionsIn(file, name) {
  const found = [];
  for (const { text } of readable(() => splitLikeSupabase(file.source)) ?? []) {
    if (!text.toLowerCase().includes(name)) continue;
    const tree = readable(() => readSql(text));
    const body = tree?.stmts?.[0]?.stmt.CreateFunctionStmt;
    const [own, schema = 'public'] = names(body?.funcname).reverse();
    if (own !== name) continue;
    const types = (body.parameters ?? [])
      .map((item) => item.FunctionParameter)
      .filter(
        (item) => !['FUNC_PARAM_OUT', 'FUNC_PARAM_TABLE'].includes(item.mode)
      )
      .map(({ argType }) => [
        names(argType?.names).at(-1),
        argType?.arrayBounds,
      ]);
    const inspection = readable(() => inspectMigrationSql(text));
    const unread = inspection?.findings.some(({ kind }) => UNREAD.test(kind));
    found.push({
      schema,
      key: JSON.stringify([schema, types]),
      file: file.path,
      inspection: unread ? null : inspection,
    });
  }
  return found;
}

// Looks routines up in the migration files `load` returns, as
// [{ path, source }] in the order they applied: for a lowercased name, the
// latest definition of each signature.
export function earlierRoutines(load) {
  let files;
  const cache = new Map();
  return (name) => {
    if (cache.has(name)) return cache.get(name);
    files ??= load();
    const latest = new Map();
    for (const file of files)
      if (mayDefine(file, name))
        for (const item of definitionsIn(file, name))
          latest.set(item.key, item);
    cache.set(name, [...latest.values()]);
    return cache.get(name);
  };
}

/**
 * What the routines that pending migrations call as they apply do, for each
 * of `inspections` (see inspectMigrationSql): { findings, notices }, lists of
 * [{ kind, line }] on the line of the call. A finding is a routine found by
 * `earlier` (see earlierRoutines), or one it calls in turn, that changes the
 * rows a loop query returns. A notice is a routine named with a schema that
 * no migration defines in a form the guard reads, once for each file; one
 * without a schema, or in a PROVIDED schema, has none.
 */
export function calleeFindings(inspections, earlier) {
  const called = calledRoutines(inspections, true);
  const pending = inspections.flatMap(({ defined }) => defined);
  const within = (name) => (item) => item.routine?.toLowerCase() === name;
  // The bodies a call of `schema`.`name` may run: the pending definition,
  // which replaces an earlier one, else the earlier ones, in its schema when
  // any is (a routine moved to it since is found by name alone).
  const bodies = ({ name, schema }) => {
    const here = pending.filter(
      (item) => item.name === name && (!schema || item.schema === schema)
    );
    if (here.length > 0)
      return inspections.map((inspection) => ({ inspection, file: null }));
    const all = earlier(name);
    const exact = all.filter((item) => item.schema === schema);
    return exact.length > 0 ? exact : all;
  };
  const visit = (call, seen, loops, unknown) => {
    const label = [call.schema, call.name].filter(Boolean).join('.');
    if (seen.has(label)) return;
    seen.add(label);
    const found = bodies(call);
    if (
      call.schema &&
      !PROVIDED.test(call.schema) &&
      (found.length === 0 || found.some(({ inspection }) => !inspection))
    )
      unknown.add(label);
    for (const { inspection, file } of found) {
      if (!inspection) continue;
      const where = file ? `, defined in ${file.split('/').at(-1)}` : '';
      // One in a pending routine known to run has its own finding.
      if (file || !called.has(call.name))
        for (const { kind } of inspection.loops.filter(within(call.name)))
          loops.add(`${kind} in ${label}${where}`);
      for (const next of inspection.callees.filter(within(call.name)))
        visit(next, seen, loops, unknown);
    }
  };
  return inspections.map(({ callees }) => {
    const findings = [];
    const notices = [];
    for (const call of callees) {
      const { line, deferred, routine } = call;
      if (deferred && !called.has(routine?.toLowerCase())) continue;
      const loops = new Set();
      const unknown = new Set();
      visit(call, new Set(), loops, unknown);
      for (const kind of loops) findings.push({ kind, line });
      for (const label of unknown) {
        const kind = `calls ${label}, whose body the guard did not find in a migration`;
        if (!notices.some((notice) => notice.kind === kind))
          notices.push({ kind, line });
      }
    }
    const once = new Map(findings.map((item) => [JSON.stringify(item), item]));
    return { findings: [...once.values()], notices };
  });
}
