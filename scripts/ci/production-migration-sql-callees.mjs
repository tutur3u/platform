// Routines that pending migration SQL runs as it applies, by a call or by a
// trigger it makes, from a definition the pending files do not hold, for the
// production migration guard. Such a routine may hold a loop over a query
// whose rows it changes (see production-migration-sql-loops.mjs), which then
// runs at once. Its body is read from the latest earlier migration file that
// defines it.
//
// What a routine altered outside the migrations, or by a statement other
// than CREATE FUNCTION or PROCEDURE, now holds is not known, nor are routines
// that a trigger already in place or a field selection (`row.f`) runs.
import { inspectMigrationSql } from './production-migration-sql-classify.mjs';
import { calledRoutines } from './production-migration-sql-joint.mjs';
import { madeRoutine } from './production-migration-sql-rules.mjs';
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
    const made = body && madeRoutine(body);
    if (made?.name !== name) continue;
    const inspection = readable(() => inspectMigrationSql(text));
    const unread = inspection?.findings.some(({ kind }) => UNREAD.test(kind));
    found.push({
      schema: made.schema,
      key: made.key,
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
 * What the routines that pending migrations run as they apply do, for each
 * of `inspections` (see inspectMigrationSql): { findings, notices }, lists of
 * [{ kind, line }] on the line of the call, or of the write that fires a
 * trigger the pending files make. A finding is a routine found by `earlier`
 * (see earlierRoutines), or one it calls in turn, that changes the rows a
 * loop query returns. A notice is a routine named with a schema that no
 * migration defines in a form the guard reads, once for each file; one
 * without a schema, or in a PROVIDED schema, has none.
 */
export function calleeFindings(inspections, earlier) {
  const called = calledRoutines(inspections, true);
  // Each record's place in the order the pending files apply.
  const placed = (field) =>
    inspections.flatMap((item, file) =>
      item[field].map((record) => ({ ...record, file }))
    );
  const before = (a, b) =>
    a.file < b.file || (a.file === b.file && a.at < b.at);
  const pending = placed('defined');
  const fires = placed('fires');
  const within = (name) => (item) => item.routine?.toLowerCase() === name;
  // The bodies a call of `schema`.`name` at `root` may run: the pending
  // definitions, and each earlier one that no pending definition of its
  // signature has replaced by then, in its schema when any is (a routine
  // moved to it since is found by name alone).
  const bodies = ({ name, schema }, root) => {
    const here = pending.filter(
      (item) => item.name === name && (!schema || item.schema === schema)
    );
    const all = earlier(name);
    const exact = all.filter((item) => item.schema === schema);
    const known = exact.length > 0 || (schema && here.length > 0) ? exact : all;
    const replaced = new Set(
      here.filter((item) => before(item, root)).map(({ key }) => key)
    );
    return {
      found: [
        ...(here.length > 0 ? inspections : []).map((inspection) => ({
          inspection,
        })),
        ...known.filter(({ key }) => !replaced.has(key)),
      ],
      // A call in a routine may come after a definition further down.
      missing:
        known.length === 0 &&
        (here.length === 0 || (!root.deferred && replaced.size === 0)),
    };
  };
  const visit = (call, root, seen, loops, unknown) => {
    const label = [call.schema, call.name].filter(Boolean).join('.');
    if (seen.has(label)) return;
    seen.add(label);
    const { found, missing } = bodies(call, root);
    if (
      call.schema &&
      !PROVIDED.test(call.schema) &&
      (missing || found.some(({ inspection }) => !inspection))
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
        visit(next, root, seen, loops, unknown);
      for (const { table } of inspection.writes.filter(within(call.name)))
        for (const next of triggered(table, root))
          visit(next, root, seen, loops, unknown);
    }
  };
  // The routines that the triggers pending files make on `table` by `root`
  // run. A write in a routine may run at any time after the routine is made.
  const triggered = (table, root) =>
    fires
      .filter((fire) => fire.table === table)
      .filter((fire) => root.deferred || !before(root, fire))
      .map(({ routine, schema }) => ({ name: routine, schema }));
  return inspections.map(({ callees, writes }, file) => {
    const findings = [];
    const notices = [];
    const runs = ({ deferred, routine }) =>
      !deferred || called.has(routine?.toLowerCase());
    const roots = [
      ...callees.filter(runs).map((call) => [call, { ...call, file }]),
      ...writes.filter(runs).flatMap((write) => {
        const root = { ...write, file };
        return triggered(write.table, root).map((call) => [call, root]);
      }),
    ];
    for (const [call, root] of roots) {
      const { line } = root;
      const loops = new Set();
      const unknown = new Set();
      visit(call, root, new Set(), loops, unknown);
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
