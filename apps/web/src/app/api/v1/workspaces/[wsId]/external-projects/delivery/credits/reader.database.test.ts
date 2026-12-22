import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { expect, it, vi } from 'vitest';
import { GET } from './route';

const query = vi.hoisted(() =>
  Object.assign(vi.fn(), { end: async () => undefined })
);
vi.mock('@opennextjs/cloudflare/cloudflare-context', () => ({
  getCloudflareContext: () => ({
    env: {
      CREDITS_HYPERDRIVE: {
        connectionString: 'postgresql://reader@example.hyperdrive.local/db',
      },
    },
    ctx: { waitUntil: () => undefined },
  }),
}));
vi.mock('postgres', () => ({ default: () => query }));
vi.mock('next/server', () => ({ connection: async () => undefined }));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimitRedis: async () => ({ allowed: true }),
}));
const ws = '123e4567-e89b-12d3-a456-426614174000';
const other = '223e4567-e89b-12d3-a456-426614174000';
const migration = readFileSync(
  resolve(
    process.cwd(),
    '../database/supabase/migrations/20261221081000_public_credits.sql'
  ),
  'utf8'
);

async function prepareFixture(db: PGlite) {
  const tables = [
    'canonical_external_projects',
    'workspace_external_project_bindings',
    'workspace_external_project_collections',
    'workspace_external_project_entries',
  ];
  await db.exec(`
    revoke create on schema public from public;
    create role anon; create role authenticated; create role service_role;
    create schema private; create schema auth;
    create function auth.uid() returns uuid language sql as $$select '${ws}'::uuid$$;
    create function public.is_org_member(uuid,uuid) returns boolean language sql
      as $$select $2 = '${ws}'::uuid$$;
    create function public.has_workspace_permission(uuid,uuid,text) returns boolean language sql
      as $$select $3 = 'publish_external_projects' and current_setting('test.publish')='yes'$$;
    create table canonical_external_projects(id text primary key,adapter text,is_active boolean);
    create table workspace_external_project_bindings(ws_id uuid primary key,canonical_project_id text,is_enabled boolean,settings jsonb default '{}');
    create table workspace_external_project_collections(id int,ws_id uuid,slug text,is_enabled boolean);
    create table workspace_external_project_entries(id int,ws_id uuid,collection_id int,slug text,status text,profile_data jsonb);
    insert into canonical_external_projects values ('one','custom',true),('two','custom',true);
    insert into workspace_external_project_bindings values ('${ws}','one',true),('${other}','two',true);
    insert into workspace_external_project_collections values (1,'${ws}','side-banners',true),
      (2,'${ws}','elsewhere',true),(3,'${other}','side-banners',true);
    insert into workspace_external_project_entries values
      (1,'${ws}',1,'_site-settings','published','{"schema":"fysh-settings/1","sideBanners":true,"credits":["sentinel"]}'),
      (2,'${ws}',1,'_site-settings','draft','{}'),(3,'${ws}',2,'_site-settings','published','{}'),
      (4,'${other}',3,'_site-settings','published','{}'),(5,'${ws}',1,'another','published','{}');
  `);
  for (const table of tables)
    await db.exec(`
    alter table ${table} enable row level security;
    grant select on ${table} to anon,authenticated;
    create policy baseline on ${table} for select to authenticated using (true);
  `);
  // Give both actors enough access to reach the trigger, independent of policy denial.
  await db.exec(`
    grant select,update on workspace_external_project_bindings to authenticated,service_role;
    create policy guard_fixture on workspace_external_project_bindings
      for all to authenticated,service_role using (true) with check (true);
  `);
  return tables;
}

it('R3 rejects a PUBLIC definer reading auth.uid even when anon has the same grant', async () => {
  const db = new PGlite();
  try {
    await prepareFixture(db);
    await db.exec(`
      create function public.credits_fixture_identity() returns uuid
        language sql security definer set search_path = pg_catalog, pg_temp
        as $$select auth.uid()$$;
      grant execute on function public.credits_fixture_identity() to public;
    `);
    await expect(db.exec(migration)).rejects.toMatchObject({
      code: 'P0001',
      message: expect.stringMatching(
        /^R3 unexpected credits_reader SECURITY DEFINER EXECUTE: [\s\S]*public\.credits_fixture_identity\(\)/
      ),
    });
  } finally {
    await db.close();
  }
}, 60000);

it('executes the migration in an isolated fixture and reads as the actual restricted role', async () => {
  const db = new PGlite();
  try {
    query.mockImplementation(
      async (parts: TemplateStringsArray, ...values: string[]) =>
        (
          await db.query(
            parts.reduce((q, part, i) => q + '$' + i + part),
            values
          )
        ).rows
    );
    const tables = await prepareFixture(db);
    const snapshot = async () => {
      const policies = (
        await db.query(`select * from pg_policies where schemaname='public'
        and roles && array['anon','authenticated','public']::name[] order by tablename,policyname`)
      ).rows;
      const rows = [];
      for (const role of ['anon', 'authenticated']) {
        await db.exec('set role ' + role);
        for (const table of tables) {
          rows.push(
            (
              await db.query(
                'select ' +
                  (table.includes('bindings') ? 'ws_id' : 'id') +
                  ' from ' +
                  table +
                  ' order by 1'
              )
            ).rows
          );
        }
        await db.exec('reset role');
      }
      return { policies, rows };
    };
    const before = await snapshot();
    await db.exec(migration);
    expect(await snapshot()).toEqual(before);
    for (const role of ['authenticated', 'service_role']) {
      await db.exec('set role ' + role);
      await expect(
        db.query(
          'update workspace_external_project_bindings set public_credits_enabled=true where ws_id=$1',
          [ws]
        )
      ).rejects.toMatchObject({
        code: '42501',
        message: 'credits_guard requires the policy RPC',
      });
      await db.exec('reset role');
    }
    const toggle = (id = ws, project = 'one', enabled = true) =>
      db.query('select public.set_workspace_public_credits($1,$2,$3) as ok', [
        id,
        project,
        enabled,
      ]);
    await db.exec("set test.publish='no'; set role authenticated");
    await expect(toggle()).rejects.toMatchObject({ code: '42501' });
    await db.exec("set test.publish='yes'");
    // Publisher in ws, no membership in other. Even a positive permission result cannot replace membership.
    expect(
      (
        await db.query(
          "select public.is_org_member($1,$2) as member_here, public.is_org_member($1,$3) as member_there, public.has_workspace_permission($2,$1,'publish_external_projects') as publisher",
          [ws, ws, other]
        )
      ).rows
    ).toEqual([{ member_here: true, member_there: false, publisher: true }]);
    await expect(toggle(other, 'two')).rejects.toMatchObject({ code: '42501' });
    expect((await toggle(ws, 'stale')).rows).toEqual([{ ok: false }]);
    expect((await toggle()).rows).toEqual([{ ok: true }]);
    await db.exec('reset role');
    expect(
      (
        await db.query(
          'select actor,ws_id,project,was_enabled,enabled from private.credits_policy_audit'
        )
      ).rows
    ).toEqual([
      {
        actor: ws,
        ws_id: ws,
        project: 'one',
        was_enabled: false,
        enabled: true,
      },
    ]);
    await db.exec('set role credits_reader');
    await expect(
      db.exec('select settings from workspace_external_project_bindings')
    ).rejects.toMatchObject({ code: '42501' });
    await expect(
      db.exec('select * from private.credits_policy_audit')
    ).rejects.toMatchObject({ code: '42501' });
    const read = (id: string) =>
      GET(new Request('https://example.org/credits'), {
        params: Promise.resolve({ wsId: id }),
      });
    const res = await read(ws);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ credits: ['sentinel'] });
    const hash = createHash('sha256')
      .update(JSON.stringify(['credits-v2', ws, 'one', ['sentinel']]))
      .digest('hex');
    expect(res.headers.get('etag')).toBe('W/"' + hash + '"');
    expect((await read(other)).status).toBe(404);
    for (const table of tables) {
      const key = table.includes('bindings') ? 'ws_id' : 'id';
      expect((await db.query('select ' + key + ' from ' + table)).rows).toEqual(
        [
          {
            [key]:
              key === 'ws_id'
                ? ws
                : table === 'canonical_external_projects'
                  ? 'one'
                  : 1,
          },
        ]
      );
      for (const sql of [
        'insert into ' + table + ' default values',
        'update ' + table + ' set ' + key + '=' + key,
        'delete from ' + table,
      ]) {
        await expect(db.exec(sql)).rejects.toMatchObject({ code: '42501' });
      }
    }
    await db.exec('reset role');
    await db.exec('set role authenticated');
    expect((await toggle(ws, 'one', false)).rows).toEqual([{ ok: true }]);
    await db.exec('reset role');
    await db.exec('set role credits_reader');
    expect((await read(ws)).status).toBe(404);
    for (const table of tables) {
      const key = table.includes('bindings') ? 'ws_id' : 'id';
      expect((await db.query('select ' + key + ' from ' + table)).rows).toEqual(
        []
      );
    }
    await db.exec('reset role');
    await db.exec('set role authenticated');
    expect((await toggle()).rows).toEqual([{ ok: true }]);
    await db.exec('reset role');
    const audit = await db.query(
      'select actor,ws_id,project,was_enabled,enabled,changed_at is not null as stamped from private.credits_policy_audit order by changed_at'
    );
    expect(audit.rows).toEqual(
      [true, false, true].map((enabled) => ({
        actor: ws,
        ws_id: ws,
        project: 'one',
        was_enabled: !enabled,
        enabled,
        stamped: true,
      }))
    );
    const flag = async () =>
      (
        await db.query(
          'select public_credits_enabled from workspace_external_project_bindings where ws_id=$1',
          [ws]
        )
      ).rows;
    await db.query(
      `insert into workspace_external_project_bindings(ws_id,canonical_project_id,is_enabled)
      values ($1,'one',true) on conflict (ws_id) do update set
      canonical_project_id=excluded.canonical_project_id, is_enabled=excluded.is_enabled`,
      [ws]
    );
    expect(await flag()).toEqual([{ public_credits_enabled: true }]);
    await db.query(
      'update workspace_external_project_bindings set is_enabled=false where ws_id=$1',
      [ws]
    );
    expect(await flag()).toEqual([{ public_credits_enabled: false }]);
    await db.query(
      'update workspace_external_project_bindings set is_enabled=true where ws_id=$1',
      [ws]
    );
    expect(await flag()).toEqual([{ public_credits_enabled: false }]);
    expect((await toggle()).rows).toEqual([{ ok: true }]);
    await db.query(
      "update workspace_external_project_bindings set canonical_project_id='two' where ws_id=$1",
      [ws]
    );
    expect(await flag()).toEqual([{ public_credits_enabled: false }]);
  } finally {
    await db.close();
  }
}, 60000);
