// Rules of the migration SQL classifier (production-migration-sql-classify.mjs)
// that read several pending migration files together: what one file does
// that can change which rows a DELETE in another deletes.
import {
  PLAIN_TYPES,
  REGULAR_OBJECTS,
  REGULAR_RELATIONS,
  REGULAR_STATEMENTS,
  SAFE_SETTINGS,
} from './production-migration-sql-policy.mjs';
import { readFindings } from './production-migration-sql-reads.mjs';
import { exact, SEQUENCE_NAME } from './production-migration-sql-rules.mjs';

// Every identifier in parse tree `tree`, added to `found`: names of
// relations, columns, routines, types, operators and other objects. The old
// and new names of renamed columns, which change what a field selection such
// as `row.field` reads, are also added to `fields` (a renamed composite type
// attribute counts as a reshape, see reshapingStatement).
export function identifiers(tree, found = [], fields = []) {
  JSON.stringify(tree, (key, value) => {
    if (key === 'String') found.push(value?.sval);
    if (typeof value?.relname === 'string') found.push(value.relname);
    if (key === 'RenameStmt') {
      const named = [value.subname, value.newname].filter(Boolean);
      found.push(...named);
      if (value.renameType === 'OBJECT_COLUMN') fields.push(...named);
    }
    return value;
  });
  return found;
}

// True when setting `name` (lowercased) to `value` (see settingFinding) can
// change how a later DELETE condition reads constants, operators and types.
// Any search_path but a routine's own SET clause (`clause`) can: one that
// leaves out a schema, such as the one an extension's operators live in,
// can turn a comparison of its type into one of text. PostgreSQL searches
// pg_catalog first, and pg_temp before it for types, unless a search_path
// names them, and an unqualified CREATE lands in the first schema it lists
// that exists. A harmless SET clause lists only plain lowercase names (a
// quoted one keeps its case and may hold commas or spaces), pg_catalog only
// first, and pg_temp only last after public or pg_catalog: an unqualified
// CREATE lands in pg_temp when the role cannot use the schemas listed
// before it. A setting name the guard cannot read refuses on its own.
export function reshapingSetting(name, value, clause = false) {
  if (name !== 'search_path')
    return !SAFE_SETTINGS.has(name) && !/^enable_/u.test(name);
  if (value === null) return false;
  if (value === undefined || !clause) return true;
  const schemas = value.split(',').map((part) => part.trim());
  const catalog = schemas.indexOf('pg_catalog');
  const temp = schemas.indexOf('pg_temp');
  const plain = schemas.every(
    (schema) =>
      /^(?:[a-z_][a-z0-9_]*|\$user)?$/u.test(schema) &&
      (!schema.startsWith('pg_') || ['pg_catalog', 'pg_temp'].includes(schema))
  );
  const before = schemas.slice(0, Math.max(temp, 0));
  return (
    !plain ||
    catalog > 0 ||
    (temp !== -1 &&
      (temp !== schemas.length - 1 ||
        !before.some((schema) => ['pg_catalog', 'public'].includes(schema))))
  );
}

// The schema and name of routine name list `list`.
const routineName = (list) => {
  const [name, schema] = exact(list).reverse();
  return { name, schema };
};

// pg_catalog, whose names PostgreSQL finds before any other schema's, and
// the temporary schemas, whose types it finds before pg_catalog's.
const SYSTEM_SCHEMA = /^pg_(?:catalog$|temp)/u;

// The name list of an object that RENAME, DROP or SET SCHEMA names.
const objectName = (item) =>
  exact(
    item?.List?.items ?? item?.TypeName?.names ?? item?.ObjectWithArgs?.objname
  );

// True when name list `names` names an object in a system schema, or may
// name a built-in type a DELETE condition casts to.
const systemName = (names) =>
  names.slice(0, -1).some((name) => SYSTEM_SCHEMA.test(name)) ||
  (names.length === 1 && PLAIN_TYPES.has(names[0]));

// The first branch of set operation `select`, which holds its INTO.
export const firstBranch = (select) =>
  select.larg ? firstBranch(select.larg) : select;

// Options that name a type or relation a statement makes besides its own: a
// range type's multirange type, and an identity or serial column's sequence.
const MADE_OPTIONS = new Set(['multirange_type_name', 'sequence_name']);

// The name lists of the types that statement `body` of kind `type` makes:
// CREATE TYPE and DOMAIN, the relations, each with a row type, that CREATE
// TABLE, VIEW, SEQUENCE and TABLE AS and SELECT INTO make, and the types and
// sequences MADE_OPTIONS name.
function madeTypes(type, body) {
  const made = [];
  const list = {
    CreateDomainStmt: body.domainname,
    CreateEnumStmt: body.typeName,
    CreateRangeStmt: body.typeName,
  }[type];
  if (list) made.push(exact(list));
  const range = {
    CompositeTypeStmt: body.typevar,
    CreateSeqStmt: body.sequence,
    CreateStmt: body.relation,
    CreateTableAsStmt: body.into?.rel,
    SelectStmt: firstBranch(body).intoClause?.rel,
    ViewStmt: body.view,
  }[type];
  if (range) made.push([range.schemaname, range.relname].filter(Boolean));
  JSON.stringify(body, (key, value) => {
    if (key === 'DefElem' && MADE_OPTIONS.has(value.defname))
      made.push(
        value.arg?.String ? [value.arg.String.sval] : objectName(value.arg)
      );
    return value;
  });
  return made;
}

// Routine kinds, whose unqualified names may name built-in routines.
const ROUTINE_KINDS = ['OBJECT_FUNCTION', 'OBJECT_PROCEDURE', 'OBJECT_ROUTINE'];

// Whether statement `body` of kind `type` can change how a DELETE condition
// reads its table without naming it: 'local' when it can for a DELETE after
// it in its own file too, 'joint' when only for one in a later file (whose
// author cannot see it), else false. Only the kinds in REGULAR_STATEMENTS
// cannot: extensions, operators, casts, collations, text search objects
// (which decide `@@`), rules and event triggers can. Of those kinds, a
// built-in routine, which an unqualified ALTER FUNCTION may name, backs
// built-in operators; and an object made, renamed, dropped or moved in a
// system schema, or a built-in type renamed, changes what names read. A
// built-in routine an unqualified name moves or renames can then be
// replaced in place. An unqualified CREATE lands in pg_temp when the current
// role cannot use the schemas a search_path lists before it, so a type made
// under a built-in type's name counts, as does a multirange type or
// sequence an option names (or one whose name it cannot read); in a routine
// body (`deferred`), whose SET clause may list pg_catalog first, any
// unqualified routine, type or relation made counts.
//
// For a later file: an enum label added or renamed changes what stored
// values equal and how they order against a label a condition names; a
// changed composite type, or a column added to a table or view (whose row
// type a column may hold), changes stored values and typed columns; a
// schema renamed or dropped can leave a search_path whose first schema is
// pg_temp; and a routine or trigger replaced, altered or given another
// owner changes the operators, casts, policies and triggers it backs, which
// find it by OID, without naming them.
export function reshapingStatement(type, body, deferred = false) {
  if (!REGULAR_STATEMENTS.has(type)) return 'local';
  if (type === 'CreateFunctionStmt') {
    const { schema } = routineName(body.funcname);
    if (schema === 'pg_catalog' || (deferred && schema === undefined))
      return 'local';
    return body.replace === true && 'joint';
  }
  if (type === 'AlterFunctionStmt') {
    const { schema } = routineName(body.func?.objname);
    return schema === undefined || schema === 'pg_catalog' ? 'local' : 'joint';
  }
  if (
    (type === 'AlterOwnerStmt' && ROUTINE_KINDS.includes(body.objectType)) ||
    (['CreateTrigStmt', 'ViewStmt'].includes(type) && body.replace === true)
  )
    return 'joint';
  if (
    madeTypes(type, body).some(
      (made) =>
        made.length === 0 || (made.length === 1 && deferred) || systemName(made)
    )
  )
    return 'local';
  if (['AlterObjectSchemaStmt', 'DropStmt', 'RenameStmt'].includes(type)) {
    const kind = body.renameType ?? body.removeType ?? body.objectType;
    const named = [body.object, ...(body.objects ?? [])].map(objectName);
    if (
      SYSTEM_SCHEMA.test(body.newschema ?? '') ||
      named.some(systemName) ||
      PLAIN_TYPES.has(body.newname) ||
      (ROUTINE_KINDS.includes(kind) && named.some((name) => name.length === 1))
    )
      return 'local';
    return !REGULAR_OBJECTS.has(kind) && 'joint';
  }
  if (type === 'AlterTableStmt' && !REGULAR_RELATIONS.has(body.objtype))
    return 'local';
  return (
    ((type === 'AlterTableStmt' &&
      (body.cmds ?? []).some(
        (cmd) => cmd.AlterTableCmd?.subtype === 'AT_AddColumn'
      )) ||
      type === 'AlterEnumStmt') &&
    'joint'
  );
}

// True when RangeVar `range`, used other than by a plain read (`read`), can
// change how built-in names read: a temporary relation, whose row type
// PostgreSQL finds before pg_catalog's types, or a system catalog, which an
// unqualified pg_ name also finds.
export function temporary(range, read) {
  const schema = range?.schemaname?.toLowerCase();
  const catalog =
    schema === 'pg_catalog' ||
    (schema === undefined && /^pg_/iu.test(range?.relname ?? ''));
  return (
    range?.relpersistence === 't' ||
    /^pg_temp/u.test(schema ?? '') ||
    (!read && catalog)
  );
}

// What inspectMigrationSql returns for each file (see the classifier).
export const INSPECTION = [
  'findings',
  'deletes',
  'cascades',
  'renames',
  'views',
  'relations',
  'routines',
  'names',
  'fields',
  'reshapes',
  'calls',
  'edges',
  'places',
  'ctes',
  'triggers',
  'runs',
  'hooks',
  'roles',
  'added',
  'loops',
  'callees',
  'defined',
  'writes',
  'fires',
];

// The lowercased names of the routines and prepared statements that run as
// the migrations `inspections` read apply. One a pending migration makes
// runs when one calls or executes it, or writes rows while it may run as a
// trigger, or calls a routine whose body does either. Any write may run any
// trigger routine, unless `attached` is set: then only a write of a table runs
// those of the triggers the migrations make on it. `earlier` (see
// earlierRoutines) finds the applied routines among them, whose bodies may
// call, or fire triggers that run, what the pending files make.
export function calledRoutines(inspections, earlier, attached = false) {
  const lower = (list) => list.map((name) => name?.toLowerCase());
  const called = new Set(inspections.flatMap(({ calls }) => lower(calls)));
  // The pending files, and the applied routines that what runs calls.
  const items = [...inspections];
  const read = new Set();
  const runs = ({ deferred, routine }) =>
    !deferred || called.has(routine?.toLowerCase());
  const written = (table) =>
    items.some((item) =>
      item.writes.some((write) => write.table === table && runs(write))
    );
  for (let size = -1; size < called.size + items.length;) {
    size = called.size + items.length;
    for (const name of called)
      if (!read.has(name)) {
        read.add(name);
        for (const { inspection } of earlier(name))
          if (inspection) items.push(inspection);
      }
    if (attached) {
      for (const { table, routine } of inspections.flatMap((i) => i.fires))
        if (written(table)) called.add(routine);
    } else if (
      items.some((item) =>
        lower(item.runs).some((name) => name === '' || called.has(name))
      )
    )
      for (const name of inspections.flatMap((i) => lower(i.triggers)))
        called.add(name);
    for (const [from, to] of items.flatMap((item) => item.edges))
      if (called.has(from?.toLowerCase())) called.add(to?.toLowerCase());
  }
  return called;
}

// What the pending files `inspections` make or change, lowercased, that the
// rows a DELETE reads may come from (see readFindings).
export function madeBy(inspections) {
  const all = (field) => inspections.flatMap((item) => item[field]);
  const lowered = (...fields) =>
    new Set(fields.flatMap(all).map((name) => name?.toLowerCase()));
  return {
    made: lowered('relations'),
    places: all('places'),
    routines: lowered('renames', 'routines'),
    hooks: all('hooks'),
    roles: all('roles').length > 0,
    added: lowered('added'),
  };
}

const CASCADING_DELETE =
  'delete-cascade (DELETE where a cascading foreign key is added to a table)';

// Findings that the statements of several migration files make together,
// as lists for each of `inspections` (see inspectMigrationSql), in the order
// they apply. A foreign key added in one file turns a DELETE in any of them
// into deletes of other tables; a routine renamed to a table's name turns
// that name in its body from the table into a qualifier of its parameters.
// A view or renamed relation can turn a DELETE from it into one of every row
// of a table, and a relation made by a pending migration holds rows the
// guard cannot see, such as none, which a DELETE condition can test: one
// stored to run later refuses when its condition depends on one being
// empty (see deleteFilter), and one that runs as the migrations apply (at
// once, or in a routine or prepared statement one of them calls, executes,
// runs as a trigger while writing rows, or reaches through other routine
// bodies) refuses when its statement reaches what they make (see
// readFindings). A field a DELETE's statement selects calls a routine of
// that name taking the row, which any pending migration may make. A DELETE or
// UPDATE of the rows a loop query returns refuses when it runs as the
// migrations apply, as a trigger only by a write of the trigger's table. Names
// compare lowercased.
//
// What another pending file does can decide a DELETE in ways no name in
// the DELETE shows: rows, sequences, settings, comments, types, collations
// and large objects it writes, and routines and inheritance it changes. A
// DELETE stored to run later (in a routine, prepared statement or pg_cron
// job) that no pending file runs is read as it is in a file of its own: it
// runs after every pending file has applied, as one a single file stores
// does. A DELETE that runs after another pending file, or a stored one that
// a pending file runs (a trigger's only by a write of its table), must be
// plain (see plainDelete), from a table
// no other such file names, read no column or field one renames, and run
// after no file that changes how its constants and operators read (see
// reshapes in the classifier). It must also be a statement of its own,
// after none in its file but other DELETEs: any other may read what the
// other files write and then change the table, its columns, routines or
// how constants read.
export function jointFindings(inspections, earlier) {
  const all = (field) => new Set(inspections.flatMap((item) => item[field]));
  const cascades = inspections.some(({ cascades }) => cascades.length > 0);
  const renamed = all('renames');
  const views = all('views');
  const created = new Set([...all('relations'), ...all('ctes')]);
  const pending = madeBy(inspections);
  const { routines } = pending;
  const called = calledRoutines(inspections, earlier);
  const looping = calledRoutines(inspections, earlier, true);
  const lower = (list) => list.map((name) => name?.toLowerCase());
  return inspections.map(({ deletes, loops }, i) => {
    const found = [];
    const add = (kind, line) => {
      if (!found.some((item) => item.kind === kind && item.line === line))
        found.push({ kind, line });
    };
    for (const { kind, line, deferred, routine } of loops)
      if (!deferred || looping.has(routine?.toLowerCase())) add(kind, line);
    for (const item of deletes) {
      const { line, table, relation, unseen, deferred } = item;
      const runs = !deferred || called.has(item.routine?.toLowerCase());
      if (cascades) add(CASCADING_DELETE, line);
      if (renamed.has(table))
        add('delete-all (routine renamed to the table)', line);
      if (views.has(relation))
        add(
          'delete-all (DELETE through a view a pending migration makes)',
          line
        );
      if (item.block.attributes.some((name) => routines.has(name)))
        add(
          'delete-all (DELETE filtered by a routine a pending migration makes)',
          line
        );
      if (unseen.some((name) => created.has(name) || SEQUENCE_NAME.test(name)))
        add(
          'delete-all (DELETE filtered by a relation a pending migration makes)',
          line
        );
      if (runs)
        for (const { kind } of readFindings(item, pending)) add(kind, line);
      const others = inspections.filter((_, j) => j < i || (deferred && j > i));
      if (others.length === 0) continue;
      if (deferred && !looping.has(item.routine?.toLowerCase())) continue;
      const theirs = (fields) =>
        new Set(others.flatMap((other) => fields.flatMap((f) => other[f])));
      const names = new Set(lower([...theirs(['names'])]));
      const fields = theirs(['fields']);
      if (!item.plain)
        add(
          'delete-all (DELETE beside other pending migrations reads more than its columns and constants)',
          line
        );
      else if (!item.alone)
        add(
          'delete-all (DELETE beside other pending migrations runs after other statements of its file)',
          line
        );
      else if (names.has(relation?.toLowerCase()))
        add(
          'delete-all (DELETE from a relation another pending migration names)',
          line
        );
      else if (item.columns.some((name) => fields.has(name)))
        add(
          'delete-all (DELETE selects a field a pending migration renames)',
          line
        );
      else if (
        others.some(
          (other) =>
            other.reshapes.length > 0 ||
            other.names.some((name) => /^pg_temp/iu.test(name ?? ''))
        )
      )
        add(
          'delete-all (DELETE after a pending migration changes how its constants and operators read)',
          line
        );
    }
    return found;
  });
}
