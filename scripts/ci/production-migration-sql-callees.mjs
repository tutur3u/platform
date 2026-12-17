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
import { calledRoutines, madeBy } from './production-migration-sql-joint.mjs';
import { readFindings } from './production-migration-sql-reads.mjs';
import { madeRoutine } from './production-migration-sql-rules.mjs';
import { readSql, SqlScanError } from './production-migration-sql-text.mjs';
import { splitLikeSupabase } from './supabase-sql-split.mjs';

const SPACE = String.raw`(?:\s|--[^\n]*\n|/\*.*?\*/)`;
const NAME = String.raw`(?:"[^"]+"|[^\s".(;]+)`;
const DEFINITION = new RegExp(
  String.raw`\b(create${SPACE}+(?:or${SPACE}+replace${SPACE}+)?)?(?:function|procedure)${SPACE}+(?:${NAME}${SPACE}*\.${SPACE}*)?(${NAME})`,
  'gisu'
);
// A rename, or a move to another schema, after which another routine answers
// to the name.
const RENAMED = new RegExp(
  String.raw`\balter${SPACE}+(?:function|procedure|routine)\b[^;]*?\brename${SPACE}+to${SPACE}+(${NAME})`,
  'gisu'
);
const MOVED = new RegExp(
  String.raw`\balter${SPACE}+(?:function|procedure|routine)${SPACE}+(?:${NAME}${SPACE}*\.${SPACE}*)?(${NAME})[^;]*?\bset${SPACE}+schema\b`,
  'gisu'
);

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

// How many CREATE statements, renames or moves for a routine of lowercased name `name` the text
// of `file` holds, also in code strings and comments, or undefined when it
// names no such routine: definitionsIn decides by parsing.
const named = new WeakMap();
function creates(file, name) {
  if (!named.has(file)) {
    const counts = new Map();
    for (const [, create, found] of [
      ...file.source.matchAll(DEFINITION),
      ...[RENAMED, MOVED].flatMap((text) =>
        [...file.source.matchAll(text)].map(([, name]) => ['', true, name])
      ),
    ]) {
      const key = found.replaceAll('"', '').toLowerCase();
      counts.set(key, (counts.get(key) ?? 0) + (create ? 1 : 0));
    }
    named.set(file, counts);
  }
  return named.get(file).get(name);
}

// The key of a definition the guard finds in a file's text but cannot read,
// such as one a DO block makes: its schema and types are not known.
const UNKNOWN = '?';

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
    found.push({
      schema: made.schema,
      key: made.key,
      file: file.path,
      inspection: readable(() => inspectMigrationSql(text)),
    });
  }
  return found;
}

// Looks routines up in the migration files `load` returns, as
// [{ path, source }] in the order they applied: for a lowercased name, the
// latest definition of each signature, and one with a null inspection when a
// file makes, renames or moves one in a way the guard cannot read. A later
// definition may be of another signature, so it does not replace that one.
export function earlierRoutines(load) {
  let files;
  const cache = new Map();
  return (name) => {
    if (cache.has(name)) return cache.get(name);
    files ??= load();
    const latest = new Map();
    for (const file of files) {
      const count = creates(file, name);
      if (count === undefined) continue;
      const found = definitionsIn(file, name);
      for (const item of found) latest.set(item.key, item);
      if (count > found.length)
        latest.set(UNKNOWN, {
          key: UNKNOWN,
          file: file.path,
          inspection: null,
        });
    }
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
 * loop query returns. Notices, once for each file, are:
 *
 * - an applied routine whose body holds what the guard refuses in a pending
 *   one, or a DELETE that reads what the pending files make;
 * - a routine that the guard cannot find for certain (see earlierRoutines),
 *   or that a pending file renames;
 * - one named with a schema, but a PROVIDED one, that no migration defines;
 * - such a change of rows that a pg_cron command makes, on its schedule.
 */
export function calleeFindings(inspections, earlier) {
  const called = calledRoutines(inspections, earlier, true);
  // Each record's place in the order the pending files apply.
  const placed = (field) =>
    inspections.flatMap((item, file) =>
      item[field].map((record) => ({ ...record, file }))
    );
  const before = (a, b) =>
    a.at < Infinity && (a.file < b.file || (a.file === b.file && a.at < b.at));
  const pending = placed('defined');
  const made = madeBy(inspections);
  const fires = placed('fires');
  const renamed = new Set(
    inspections.flatMap(({ renames }) => renames.map((to) => to.toLowerCase()))
  );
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
    const exact = all.filter((item) => schema && item.schema === schema);
    const unread = all.filter(({ key }) => key === UNKNOWN);
    const known =
      exact.length > 0 || (schema && here.length > 0)
        ? [...exact, ...unread]
        : all;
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
      unsure:
        renamed.has(name) ||
        known.some(({ key, inspection }) => !inspection && !replaced.has(key)),
    };
  };
  const visit = (call, root, seen, loops, noted) => {
    const label = [call.schema, call.name].filter(Boolean).join('.');
    if (seen.has(label)) return;
    seen.add(label);
    const { found, missing, unsure } = bodies(call, root);
    if (unsure || (missing && call.schema && !PROVIDED.test(call.schema)))
      noted.add(
        `calls ${label}, whose body the guard did not find in a migration`
      );
    for (const { inspection, file } of found) {
      if (!inspection) continue;
      const where = file ? `, defined in ${file.split('/').at(-1)}` : '';
      if (file)
        for (const { kind } of [
          ...inspection.findings,
          ...inspection.deletes.flatMap((item) => readFindings(item, made)),
        ])
          noted.add(`calls ${label}${where}, which holds: ${kind}`);
      // One in a pending routine known to run has its own finding.
      if (file || !called.has(call.name))
        for (const { kind } of inspection.loops.filter(within(call.name)))
          loops.add(`${kind} in ${label}${where}`);
      // A call that no body holds is the default of a parameter.
      for (const next of inspection.callees.filter(
        (item) => within(call.name)(item) || (file && !item.deferred)
      ))
        visit(next, root, seen, loops, noted);
      for (const { table } of inspection.writes.filter(within(call.name)))
        for (const next of triggered(table, root))
          visit(next, root, seen, loops, noted);
    }
  };
  // The routines that the triggers pending files make on `table` by `root`
  // run. A write in a routine may run at any time after the routine is made.
  const triggered = (table, root) =>
    fires
      .filter((fire) => fire.table === table)
      .filter((fire) => root.deferred || !before(root, fire))
      .map(({ routine, schema }) => ({ name: routine, schema }));
  return inspections.map(({ callees, loops: own, writes }, file) => {
    const findings = [];
    const notices = [];
    const notice = (kind, line) => {
      if (!notices.some((item) => item.kind === kind))
        notices.push({ kind, line });
    };
    // A pg_cron command, which no routine holds, runs from the end of its file.
    const scheduled = ({ deferred, routine }) => deferred && !routine;
    const place = (record) =>
      scheduled(record)
        ? { ...record, file, at: Infinity }
        : { ...record, file };
    const runs = (record) =>
      !record.deferred ||
      scheduled(record) ||
      called.has(record.routine.toLowerCase());
    const roots = [
      ...callees.filter(runs).map((call) => [call, place(call)]),
      ...writes.filter(runs).flatMap((write) => {
        const root = place(write);
        return triggered(write.table, root).map((call) => [call, root]);
      }),
    ];
    const schedules = (kind) => `schedules with pg_cron a ${kind}`;
    for (const { kind, line } of own.filter(scheduled))
      notice(schedules(kind), line);
    for (const [call, root] of roots) {
      const { line } = root;
      const loops = new Set();
      const noted = new Set();
      visit(call, root, new Set(), loops, noted);
      for (const kind of loops)
        if (scheduled(root)) notice(schedules(kind), line);
        else findings.push({ kind, line });
      for (const kind of noted) notice(kind, line);
    }
    const once = new Map(findings.map((item) => [JSON.stringify(item), item]));
    return { findings: [...once.values()], notices };
  });
}
