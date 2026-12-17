// What the statement holding a DELETE reads, for the migration SQL
// classifier (production-migration-sql-classify.mjs): each statement it
// parses, whether a file sends it or a DO block, routine body or EXECUTE
// string runs it, has one record, a block. Rows, routines and settings a
// pending migration makes may reach a DELETE through any part of its
// statement, such as another CTE, so the guard reads the block whole (see
// readFindings).
import { attributes, names } from './production-migration-sql-rules.mjs';

// Routines that read relations, sequences or other objects PostgreSQL finds
// by a name or OID given as a value (sizes, statistics, privileges, XML
// exports, sequence values, catalog lookups), and casts to the types that
// look objects up so. A relation read that way shows no name the guard can
// match.
const LOOKUP_ROUTINE =
  /^(?:pg_|table_to_|cursor_to_|query_to_|schema_to_|database_to_|to_reg|has_|(?:next|curr|set|last)val$)/u;
const LOOKUP_TYPE =
  /^reg(?:class|collation|config|dictionary|namespace|oper|operator|proc|procedure|role|type)$/u;
// System catalogs and views, which describe relations a pending migration
// makes.
const CATALOG_SCHEMA = /^(?:pg_|information_schema$)/u;

export const newBlock = () => ({
  relations: [],
  functions: [],
  strings: [],
  attributes: [],
  columns: [],
  lookups: false,
  reshaped: false,
});

// The object a string names when read as a relation or routine name: its
// last dotted part without quotes or argument list, lowercased.
const objectNameOf = (text) =>
  text
    .replace(/\(.*$/su, '')
    .split('.')
    .at(-1)
    .replaceAll('"', '')
    .trim()
    .toLowerCase();

// Statements that write rows, whose target a RETURNING list reads.
const WRITES = ['DeleteStmt', 'InsertStmt', 'UpdateStmt'];

// Adds what parse tree `stmt` reads to `block`: every relation it names,
// tagged or held in a typed field such as an INSERT's `relation` (with its
// schema, lowercased), but the target of a write without a RETURNING list,
// which shows no row of it to the statements around it (`write` marks one
// with a list); the routines it calls and the fields it selects, which may
// call routines of a row; the columns it reads; and its string constants,
// which may name a relation or routine a lookup reads. `lookups` is set when
// it reads a system catalog or looks an object up by name or OID.
export function readsInto(stmt, block) {
  const written = new Map();
  JSON.stringify(stmt ?? null, (key, value) => {
    if (WRITES.includes(key))
      written.set(value.relation, (value.returningList ?? []).length > 0);
    if (typeof value?.relname === 'string' && written.get(value) !== false) {
      const schema = value.schemaname?.toLowerCase();
      const name = value.relname.toLowerCase();
      block.relations.push({ name, schema, write: written.has(value) });
      if (
        CATALOG_SCHEMA.test(schema ?? '') ||
        (schema === undefined && /^pg_/iu.test(value.relname))
      )
        block.lookups = true;
    }
    if (key === 'FuncCall' || key === 'funccall') {
      const name = names(value.funcname).at(-1) ?? '';
      block.functions.push(name);
      if (LOOKUP_ROUTINE.test(name)) block.lookups = true;
    }
    if (
      key === 'TypeCast' &&
      LOOKUP_TYPE.test(names(value.typeName?.names).at(-1) ?? '')
    )
      block.lookups = true;
    if (key === 'A_Const' && typeof value.sval?.sval === 'string')
      block.strings.push(objectNameOf(value.sval.sval));
    if (key === 'ColumnRef')
      block.columns.push(value.fields?.at(-1)?.String?.sval?.toLowerCase());
    return value;
  });
  block.attributes.push(...attributes(stmt).map((n) => n.toLowerCase()));
}

// Findings for DELETE `item` (see the classifier) that runs as the pending
// migrations apply: at once, or stored in a routine or prepared statement
// one of them runs. `pending` holds, lowercased, what they make: relations
// (`made`, with each one's schema in `places`), routines and prepared
// statements, changes to tables (`hooks`, see the classifier) and the
// columns they add (`added`, as table.column); `roles` is set when one
// changes the role queries run as, or which roles a table's policies hold
// for.
//
// The DELETE refuses when its block reads such a relation other than its
// table (or the table's name made in another schema), names one in a
// string, or calls such a routine; reads a table whose columns or rows
// change, or whose policies change while `roles` is set, or reads rows a
// write returns from a table whose triggers or defaults change (other than
// its own table, which these only keep rows from, but for its policies);
// reads a system catalog or looks an object up by name or OID; reads a
// column a pending migration adds to its table; or runs after a statement
// of its file, or in one, that changes how constants and operators read.
export function readFindings(item, pending) {
  const { made, places, routines, hooks, roles, added } = pending;
  const { block, line } = item;
  const found = [];
  const add = (kind) => found.push({ kind, line });
  const target = item.relation?.toLowerCase();
  const schema = item.schema?.toLowerCase() || 'public';
  const elsewhere = places.some(
    (place) => place.name === target && (place.schema || 'public') !== schema
  );
  const other = (name) => name !== target || elsewhere;
  if (
    block.relations.some(({ name }) => made.has(name) && other(name)) ||
    block.strings.some((name) => made.has(name) && other(name))
  )
    add('delete-all (DELETE filtered by a relation a pending migration makes)');
  if ([...block.functions, ...block.strings].some((name) => routines.has(name)))
    add('delete-all (DELETE filtered by a routine a pending migration makes)');
  const hooked = (kind) =>
    new Set(hooks.filter((hook) => hook.kind === kind).map((h) => h.table));
  const [reads, writes, policies] = ['read', 'write', 'policy'].map(hooked);
  const changed = ({ name, write }) =>
    (roles && policies.has(name)) ||
    (name !== target && (reads.has(name) || (write && writes.has(name))));
  if (block.relations.some(changed))
    add(
      'delete-all (DELETE reads a table whose policies, triggers or columns a pending migration changes)'
    );
  if (block.lookups)
    add('delete-all (DELETE reads a system catalog or looks objects up)');
  if (
    !made.has(target) &&
    block.columns.some((name) => added.has(`${target}.${name}`))
  )
    add('delete-all (DELETE filtered by a column a pending migration adds)');
  if (item.reshaped || block.reshaped)
    add(
      'delete-all (DELETE after a statement of its file changes how its constants and operators read)'
    );
  return found;
}
