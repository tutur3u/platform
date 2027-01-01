import { readFileSync } from 'node:fs';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import postgres from 'postgres';

type Row = Record<string, string | null>;
type RpcArgs = Parameters<
  typeof import('./entry-receipts').recordEntryWithReceipt
>[1];

export const workspaces = [
  '10000000-0000-4000-8000-000000000001',
  '10000000-0000-4000-8000-000000000002',
] as const;
export const trackers = [
  '20000000-0000-4000-8000-000000000001',
  '20000000-0000-4000-8000-000000000002',
  '20000000-0000-4000-8000-000000000003',
] as const;
export const users = [
  '30000000-0000-4000-8000-000000000001',
  '30000000-0000-4000-8000-000000000002',
] as const;
export const receipts = 'workspace_habit_tracker_entry_receipts';

export function connectHabitTestDatabase(socket: string | undefined) {
  return postgres({
    host: socket,
    database: 'postgres',
    username: 'habit_fixture',
    max: 1,
    prepare: false,
    onnotice: () => {},
    connection: { statement_timeout: 5000 },
    types: {
      numeric: { to: 1700, from: [20, 1700], serialize: String, parse: Number },
      date: { to: 1082, from: [1082], serialize: String, parse: String },
      timestamp: {
        to: 1184,
        from: [1184],
        serialize: String,
        parse: (value: string) =>
          value.replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00'),
      },
    },
  });
}

export function readHabitDatabaseFile(file: string) {
  return readFileSync(
    new URL(`../../../../database/${file}`, import.meta.url),
    'utf8'
  );
}

export async function installHabitSchema(sql: postgres.Sql) {
  await sql.unsafe(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create function auth.uid() returns uuid language sql as 'select null::uuid';
    create table public.workspaces (id uuid primary key, personal boolean);
    create table public.users (id uuid primary key);
    create table public.workspace_members (ws_id uuid, user_id uuid);
  `);
  const migration = (name: string) =>
    readHabitDatabaseFile(`supabase/migrations/${name}`);
  const updatedAtFunction = migration(
    '20251102072057_email_blacklist.sql'
  ).match(
    /CREATE OR REPLACE FUNCTION public\.update_updated_at_column\(\)[\s\S]*?\$\$ language plpgsql;/i
  )?.[0];
  if (!updatedAtFunction)
    throw new Error('Habit updated_at trigger function is missing');
  await sql.unsafe(updatedAtFunction);
  await sql.unsafe(
    migration('20260324110000_add_workspace_habit_trackers.sql')
  );
  await sql.unsafe(
    migration('20261025125800_add_habit_tracker_entry_receipts.sql')
  );
  await sql.unsafe(`
    alter table public.workspace_habit_trackers add column is_private boolean default false;
    grant select on public.workspaces, public.workspace_habit_trackers to service_role;
    grant select, insert, update, delete on public.workspace_habit_tracker_entries to service_role;
  `);
  await sql`insert into public.workspaces (id, personal) values (${workspaces[0]}, false), (${workspaces[1]}, false)`;
  await sql`insert into public.users values (${users[0]}), (${users[1]})`;
  for (const [index, id] of trackers.entries()) {
    await sql`insert into public.workspace_habit_trackers
      (id, ws_id, created_by, name, tracking_mode, input_schema)
      values (${id}, ${index === 2 ? workspaces[1] : workspaces[0]}, ${users[1]}, 'Daily mood', 'daily_summary',
        '[{"key":"value","label":"Mood","type":"number"}]'::jsonb)`;
  }
}

// Run every query as its own statement, as PostgREST does. Honor the filters
// and conflict target supplied by the handler so a missing guard fails the test.
export function habitDbClient(
  sql: postgres.Sql,
  inTransaction = () => false
): TypedSupabaseClient {
  const from = (table: string) => {
    let where = sql`true`;
    let deleting = false;
    let updateStatement:
      | (() => postgres.PendingQuery<postgres.Row[]>)
      | undefined;
    let columns: postgres.Fragment | postgres.Helper<string[]> = sql`*`;
    const execute = () => {
      if (deleting)
        return sql`delete from public.${sql(table)} where ${where} returning ${columns}`;
      if (updateStatement) return updateStatement();
      return sql`select ${columns} from public.${sql(table)} where ${where}`;
    };
    async function one(required: boolean) {
      try {
        const rows = await execute();
        if (rows.length > 1 || (required && rows.length !== 1)) {
          return { data: null, error: { code: 'PGRST116' } };
        }
        return { data: rows[0] ?? null, error: null };
      } catch (error) {
        return { data: null, error };
      }
    }
    const query = {
      select(selection: string) {
        columns =
          selection === '*'
            ? sql`*`
            : selection === '*,revision'
              ? sql`*, revision`
              : sql(selection.split(',').map((key) => key.trim()));
        return query;
      },
      eq(key: string, value: string | number) {
        where = sql`${where} and ${sql(key)} = ${value}`;
        return query;
      },
      is(key: string, value: null) {
        where = sql`${where} and ${sql(key)} is not distinct from ${value}`;
        return query;
      },
      match(filters: Record<string, string>) {
        for (const [key, value] of Object.entries(filters))
          query.eq(key, value);
        return query;
      },
      delete() {
        deleting = true;
        return query;
      },
      update(fields: Record<string, postgres.JSONValue>) {
        const changes = sql(
          Object.fromEntries(
            Object.entries(fields).map(([key, value]) => [
              key,
              key === 'tags' && Array.isArray(value)
                ? sql.array(value)
                : typeof value === 'object' && value !== null
                  ? sql.json(value)
                  : value,
            ])
          )
        );
        updateStatement = () =>
          sql`update public.${sql(table)} set ${changes} where ${where} returning ${columns}`;
        return query;
      },
      then(
        resolve: (result: {
          data: postgres.Row[] | null;
          error: unknown;
        }) => void
      ) {
        return execute().then(
          (data) => resolve({ data, error: null }),
          (error: unknown) => resolve({ data: null, error })
        );
      },
      single: () => one(true),
      maybeSingle: () => one(false),
      async upsert(
        row: Row,
        {
          onConflict,
          ignoreDuplicates,
        }: { onConflict: string; ignoreDuplicates: boolean }
      ) {
        if (!ignoreDuplicates)
          throw new Error('Receipt conflicts must be ignored');
        try {
          await sql`insert into public.${sql(table)} ${sql(row)} on conflict (${sql(onConflict.split(','))}) do nothing`;
          return { error: null };
        } catch (error) {
          return { error };
        }
      },
    };
    return query;
  };
  const rpc = async (name: string, a: RpcArgs) => {
    const useSavepoint = inTransaction();
    if (useSavepoint) await sql`savepoint habit_test_request`;
    try {
      const data =
        name === 'habit_tracker_entry_operation_state'
          ? await sql`select * from public.${sql(name)}(${a.p_ws_id}, ${a.p_tracker_id}, ${a.p_user_id}, ${a.p_idempotency_key})`
          : await sql`select * from public.${sql(name)}(
        ${a.p_ws_id}, ${a.p_tracker_id}, ${a.p_user_id}, ${a.p_idempotency_key},
        ${a.p_request_hash}, ${a.p_entry_kind}, ${a.p_entry_date}, ${a.p_occurred_at},
        ${sql.json(a.p_values as postgres.JSONValue)}, ${a.p_primary_value},
        ${a.p_note}, ${sql.array(a.p_tags)}::text[])`;
      if (useSavepoint) await sql`release savepoint habit_test_request`;
      return { data, error: null };
    } catch (error) {
      if (useSavepoint) {
        await sql`rollback to savepoint habit_test_request`;
        await sql`release savepoint habit_test_request`;
      }
      return { data: null, error };
    }
  };
  return { from, rpc } as unknown as TypedSupabaseClient;
}
