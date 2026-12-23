// Exercise the actual tagged statement against isolated synthetic tables only.
import { PGlite } from '@electric-sql/pglite';
import { expect, it, vi } from 'vitest';
import { GET, HEAD } from './route';

const sql = vi.hoisted(() =>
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
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimitRedis: async () => ({ allowed: true }),
}));
vi.mock('postgres', () => ({ default: () => sql }));
vi.mock('next/server', () => ({ connection: async () => undefined }));

const ws = '123e4567-e89b-12d3-a456-426614174000';
const other = '223e4567-e89b-12d3-a456-426614174000';

it('isolates published settings and rechecks binding on both methods', async () => {
  const db = new PGlite();
  try {
    sql.mockImplementation(
      async (parts: TemplateStringsArray, ...values: string[]) => {
        const query = parts.reduce((text, piece, i) => text + '$' + i + piece);
        return (await db.query(query, values)).rows;
      }
    );
    await db.exec(`
      create table canonical_external_projects
        (id text, adapter text, is_active boolean);
      create table workspace_external_project_bindings
        (ws_id uuid, canonical_project_id text, is_enabled boolean, public_credits_enabled boolean default true);
      create table workspace_external_project_collections
        (id int, ws_id uuid, slug text, is_enabled boolean);
      create table workspace_external_project_entries
        (id int, ws_id uuid, collection_id int, slug text, status text, profile_data jsonb);
      insert into canonical_external_projects values ('credits-test','custom',true);
      insert into workspace_external_project_bindings values ('${ws}','credits-test',true);
      insert into workspace_external_project_collections values
        (1,'${ws}','side-banners',true), (2,'${other}','side-banners',true);
      insert into workspace_external_project_entries values
        (1,'${ws}',1,'_site-settings','published',
         '{"schema":"fysh-settings/1","sideBanners":false,"credits":["A"],"featuredCharacterId":"private"}'),
        (2,'${other}',1,'_site-settings','published','{}'),
        (3,'${ws}',2,'_site-settings','published','{}');
    `);
    const read = (tag = '', head = false) =>
      (head ? HEAD : GET)(
        new Request('https://example.org/credits', {
          method: head ? 'HEAD' : 'GET',
          headers: { 'If-None-Match': tag },
        }),
        { params: Promise.resolve({ wsId: ws }) }
      );
    const expected404 = JSON.stringify([
      404,
      [
        ['cache-control', 'private, no-store'],
        ['cdn-cache-control', 'no-store'],
        ['vercel-cdn-cache-control', 'no-store'],
      ],
      [],
    ]);
    const missing = async (tenant: string, state: string) => {
      for (const handler of [GET, HEAD]) {
        const response = await handler(
          new Request('https://example.org/credits', {
            method: handler === HEAD ? 'HEAD' : 'GET',
            headers: { 'If-None-Match': '*' },
          }),
          { params: Promise.resolve({ wsId: tenant }) }
        );
        expect(response.status).toBe(404);
        expect(response.body).toBeNull();
        const actual = JSON.stringify([
          response.status,
          Array.from(response.headers.entries()),
          Array.from(new Uint8Array(await response.arrayBuffer())),
        ]);
        expect(actual, state).toBe(expected404);
      }
    };
    await missing(other, 'no binding');
    await missing('323e4567-e89b-12d3-a456-426614174000', 'unknown workspace');
    const initial = await read();
    expect(initial.status).toBe(200);
    expect(await initial.json()).toEqual({ credits: ['A'] });
    const tag = initial.headers.get('etag')!;
    expect((await read(tag, true)).status).toBe(304);
    await db.exec('begin read only');
    try {
      expect((await read(tag)).status).toBe(503);
      expect((await read(tag, true)).status).toBe(503);
    } finally {
      await db.exec('rollback');
    }
    await db.exec(
      'update workspace_external_project_collections set is_enabled = false'
    );
    expect(await (await read(tag)).json()).toEqual({ credits: null });
    await db.exec(
      'update workspace_external_project_collections set is_enabled = true'
    );
    for (const [table, column] of [
      ['workspace_external_project_bindings', 'is_enabled'],
      ['workspace_external_project_bindings', 'public_credits_enabled'],
      ['canonical_external_projects', 'is_active'],
    ] as const) {
      await db.exec(`update ${table} set ${column} = false`);
      await missing(ws, column);
      expect((await read(tag, true)).status).toBe(404);
      await db.exec(`update ${table} set ${column} = true`);
    }
    await db.exec(
      "update canonical_external_projects set adapter = 'different'"
    );
    await missing(ws, 'non-custom adapter');
    await db.exec("update canonical_external_projects set adapter = 'custom'");
    await db.exec(
      'insert into workspace_external_project_bindings select * from workspace_external_project_bindings'
    );
    await missing(ws, 'ambiguous binding');
    await db.exec(
      'delete from workspace_external_project_bindings where ctid in (select ctid from workspace_external_project_bindings limit 1)'
    );
    await db.exec(`
      update workspace_external_project_entries
      set profile_data = jsonb_set(profile_data, '{credits}', '[]') where id = 1
    `);
    const edited = await read(tag);
    expect(await edited.json()).toEqual({ credits: [] });
    const editedTag = edited.headers.get('etag')!;
    expect(editedTag).toBeTruthy();
    expect(editedTag).not.toBe(tag);
    expect((await read(editedTag, true)).status).toBe(304);
    await db.exec(
      "update workspace_external_project_entries set status = 'draft' where id = 1"
    );
    expect(await (await read(editedTag)).json()).toEqual({ credits: null });
    await db.exec(`
      update workspace_external_project_entries set status = 'published' where id = 1;
      insert into workspace_external_project_entries
        select * from workspace_external_project_entries where id = 1
    `);
    expect((await read('*')).status).toBe(503);
    await db.exec(
      "update workspace_external_project_entries set profile_data = '{}' where id = 1"
    );
    await db.exec(
      'delete from workspace_external_project_entries where ctid in (select ctid from workspace_external_project_entries where id = 1 limit 1)'
    );
    expect((await read('*', true)).status).toBe(503);
  } finally {
    await db.close();
  }
}, 30_000);
