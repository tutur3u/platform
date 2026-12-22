/**
 * Proves that the guard at the start of the integrity migration notices every
 * piece of the earlier instrument migrations. The pieces come from the live
 * catalog, not from the guard's own list, so one the guard forgot fails here.
 */

const TABLES = `
  select c.oid, c.relname as name from pg_class c
  where c.relnamespace = 'private'::regnamespace and c.relkind = 'r'
    and (c.relname like 'finance\\_instrument%' or c.relname like 'finance\\_rate%')`;

/** One row per piece: what to remove, and what the guard must then say. */
const PIECES = `
  with t as (${TABLES}),
  f as (
    select p.oid, p.proname as name, p.oid::regprocedure::text as signature
    from pg_proc p where p.pronamespace = 'private'::regnamespace
  ),
  g as (
    select g.tgname as name, g.tgrelid::regclass::text as on_table
    from pg_trigger g where not g.tgisinternal
      and g.tgrelid in (select oid from t union all select 'public.wallet_transactions'::regclass)
  ),
  roles (role) as (values ('anon'), ('authenticated'))
  select coalesce(json_agg(x), '[]') from (
    select 'table' as kind, name, format('drop table private.%I cascade', name) as remove,
      format('table %s is missing', name) as says from t
    union all
    select 'column', a.attname, format('alter table private.%I drop column %I cascade', t.name, a.attname),
      format('column %s.%s is missing', t.name, a.attname)
      from t join pg_attribute a on a.attrelid = t.oid and a.attnum > 0 and not a.attisdropped
    union all
    select 'row security', name, format('alter table private.%I disable row level security', name),
      format('row security is off on %s', name) from t
    union all
    select 'policy', name, format('create policy probe on private.%I for select to anon using (true)', name),
      format('unexpected policy on %s', name) from t
    union all
    select 'table grant', t.name, format('revoke %s on private.%I from service_role', a.privilege_type, t.name),
      format('service_role cannot %s %s', a.privilege_type, t.name)
      from t join pg_class c on c.oid = t.oid cross join aclexplode(c.relacl) a
      where a.grantee = 'service_role'::regrole
    union all
    select 'client table grant', name, format('grant %s on private.%I to %I', p.privilege, name, role),
      format('%s can use table %s', role, name)
      from t cross join roles
      cross join (values ('select'), ('insert'), ('update'), ('delete'), ('truncate'), ('select (ws_id)')) p (privilege)
    union all
    select 'trigger', name, format('drop trigger %I on %s', name, on_table),
      format('trigger %s is missing or off', name) from g
    union all
    select 'trigger switch', name, format('alter table %s disable trigger %I', on_table, name),
      format('trigger %s is missing or off', name) from g
    union all
    select 'function', name, format('drop function %s cascade', signature),
      format('function %s is missing', name) from f
    union all
    select 'function grant', name, format('revoke execute on function %s from service_role', signature),
      format('service_role cannot execute %s', name) from f
    union all
    select 'client function grant', name, format('grant execute on function %s to %I', signature, role),
      format('%s can execute %s', role, name) from f cross join roles
    union all
    select 'public function grant', name, format('grant execute on function %s to public', signature),
      format('anon can execute %s', name) from f
    union all
    select 'schema grant', 'private', 'revoke usage on schema private from service_role',
      'service_role cannot use schema private'
  ) x`;

/** What the earlier migrations are known to have made. */
const EXPECTED = {
  function: 30,
  'row security': 11,
  table: 11,
  trigger: 7,
};

export function extractBaseCheck(migration) {
  const [block, ...rest] =
    migration.match(/^do \$base\$\n[\s\S]*?\n\$base\$;$/gm) ?? [];
  if (!block || rest.length > 0) throw new Error('Expected one base check');
  return block;
}

/**
 * @param {(sql: string) => string} psql runs a script and returns its output
 * @param {{ baseMigrations: string, migration: string }} sources
 */
export function verifyBaseCheck(psql, { baseMigrations, migration }) {
  const check = extractBaseCheck(migration);
  // Read-only, so a check that wrote or repaired anything would fail.
  psql(`begin transaction read only;\n${check}\nrollback;`);

  // Later migrations may add to these tables; the check is about the first ones.
  const named = new Set(baseMigrations.match(/\w+/g));
  const functions = new Set(
    [...baseMigrations.matchAll(/^create function private\.(\w+)/gm)].map(
      (match) => match[1]
    )
  );
  const pieces = JSON.parse(psql(`${PIECES};`)).filter(({ kind, name }) =>
    (kind.includes('function') ? functions : named).has(name)
  );
  const counts = Object.groupBy(pieces, ({ kind }) => kind);
  for (const [kind, expected] of Object.entries(EXPECTED)) {
    const found = counts[kind]?.length ?? 0;
    if (found !== expected)
      throw new Error(`Base check: ${found} ${kind} pieces, not ${expected}`);
  }

  // Each removal is undone by its own subtransaction.
  psql(`do $probe$
declare
  v_piece record;
  v_said text;
  v_unnoticed text[] := '{}';
begin
  for v_piece in
    select * from json_to_recordset($pieces$${JSON.stringify(pieces)}$pieces$)
      as x (remove text, says text)
  loop
    v_said := '';
    begin
      execute v_piece.remove;
      execute $check$${check}$check$;
      raise exception using errcode = 'P0001', message = 'not noticed';
    exception when sqlstate '55000' or sqlstate 'P0001' then
      get stacked diagnostics v_said = message_text;
    end;
    if strpos(v_said, 'nothing was changed: ') = 0 or strpos(v_said, v_piece.says) = 0 then
      v_unnoticed := v_unnoticed || v_piece.remove;
    end if;
  end loop;
  if v_unnoticed <> '{}' then
    raise exception 'Base check did not notice: %', array_to_string(v_unnoticed, '; ');
  end if;
end;
$probe$;`);

  const summary = Object.entries(counts)
    .map(([kind, list]) => `${kind} ${list.length}`)
    .join(', ');
  console.log(
    `ok - base check noticed all ${pieces.length} removals (${summary})`
  );
}
