import { createHash } from 'node:crypto';
import { getCloudflareContext } from '@opennextjs/cloudflare/cloudflare-context';
import { resolveAppCredentialClientIp } from '@tuturuuu/utils/abuse-protection/client-ip';
import { isWorkspaceUuidLiteral } from '@tuturuuu/utils/workspace-helper';
import { connection } from 'next/server';
import postgres from 'postgres';
import { ifNoneMatchMatches } from '@/lib/external-projects/http-cache';
import { checkRateLimitRedis } from '@/lib/rate-limit';

declare global {
  interface CloudflareEnv {
    /** Hyperdrive to Postgres as `credits_reader` (api-core family only). */
    CREDITS_HYPERDRIVE?: Readonly<{ connectionString: string }>;
  }
}

/**
 * One short-lived client per request over the Hyperdrive binding, closed when
 * the query settles. The Hyperdrive configuration holds the credential, has
 * caching disabled and verifies the Supabase pooler with `verify-full` against
 * the Supabase root CA. The connection string addresses Hyperdrive inside
 * Cloudflare, so this client sets no TLS option of its own. There is no other
 * way to the database: without the binding the route answers 503.
 */
function creditsReader() {
  const { env, ctx } = getCloudflareContext();
  const url = env.CREDITS_HYPERDRIVE?.connectionString;
  if (!url) throw new Error('Missing reader binding');
  if (!['postgres:', 'postgresql:'].includes(new URL(url).protocol)) {
    throw new Error('Invalid reader binding');
  }
  const sql = postgres(url, {
    max: 1,
    fetch_types: false,
    prepare: true,
    connect_timeout: 3,
    idle_timeout: 1,
    max_lifetime: 30,
    onnotice: () => {},
  });
  const close = () =>
    ctx.waitUntil(sql.end({ timeout: 0 }).catch(() => undefined));
  return { sql, close };
}

type Context = { params: Promise<{ wsId: string }> };
type Row = {
  writer: boolean;
  workspace: string | null;
  project: string | null;
  present: boolean;
  valid: boolean | null;
  lines: string | null;
};

const headers = {
  'Cache-Control': 'private, no-store',
  'CDN-Cache-Control': 'no-store',
  'Vercel-CDN-Cache-Control': 'no-store',
};

function empty(status: number) {
  return new Response(null, { status, headers });
}

function validLine(value: unknown): value is string {
  if (typeof value !== 'string' || !value || value.length > 160) return false;
  return value === value.trim() && !/[<>\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(value);
}

async function serve(request: Request, context: Context, head: boolean) {
  try {
    await connection();
    const { wsId } = await context.params;
    if (
      wsId.length !== 36 ||
      !isWorkspaceUuidLiteral(wsId) ||
      new URL(request.url).search
    ) {
      return empty(400);
    }
    const workspace = wsId.toLowerCase();
    // One budget across workspaces, validators and methods. Unverified
    // Worker origins share the resolver's conservative unknown bucket.
    const ip = resolveAppCredentialClientIp(request.headers);
    const bucket = createHash('sha256').update(ip).digest('hex');
    const tenant = createHash('sha256').update(workspace).digest('hex');
    for (const scope of ['ip', 'ws'] as const) {
      const limit = await checkRateLimitRedis(
        `delivery:credits:${scope}:${scope === 'ip' ? bucket : tenant}`,
        { maxRequests: 120, windowMs: 60_000 },
        { failClosed: true }
      );
      if (limit.unavailable || typeof limit.allowed !== 'boolean') {
        return empty(503);
      }
      if (!limit.allowed) {
        if (scope === 'ws') console.warn('credits_workspace_429');
        const response = empty(429);
        const seconds = Math.max(
          1,
          limit.reset - Math.floor(Date.now() / 1000)
        );
        response.headers.set('Retry-After', String(seconds));
        return response;
      }
    }
    const reader = creditsReader();
    // One statement snapshot. Keep the writer result even on a binding miss.
    // Hyperdrive never caches a query whose text calls now(), so withdrawn
    // consent applies at once even if the configuration allowed caching.
    const rows = await reader.sql<Row[]>`
      with origin as (
        select not pg_catalog.pg_is_in_recovery()
          and pg_catalog.current_setting('transaction_read_only') = 'off' as writer,
          now() as read_at
      ), eligible as (
        select b.ws_id, p.id
        from public.workspace_external_project_bindings b
        join public.canonical_external_projects p on p.id = b.canonical_project_id
        where b.ws_id = ${workspace}::uuid and b.is_enabled
          and b.public_credits_enabled and p.adapter = 'custom' and p.is_active
      ), allowed as (
        select * from eligible where (select count(*) from eligible) = 1
      )
      select o.writer, a.ws_id::text as workspace, a.id as project,
        e.id is not null as present,
        (e.profile_data->>'schema' = 'fysh-settings/1'
          and jsonb_typeof(e.profile_data->'sideBanners') = 'boolean'
          and coalesce(octet_length((e.profile_data->'credits')::text), 0) <= 16384
        ) as valid,
        case when octet_length((e.profile_data->'credits')::text) <= 16384
          then (e.profile_data->'credits')::text end as lines
      from origin o
      left join allowed a on o.writer
      left join public.workspace_external_project_collections c
        on c.ws_id = a.ws_id and c.slug = 'side-banners' and c.is_enabled
      left join public.workspace_external_project_entries e
        on e.ws_id = a.ws_id and e.collection_id = c.id
          and e.slug = '_site-settings' and e.status = 'published'
      limit 2
    `.finally(reader.close);
    const row = rows[0];
    if (rows.length !== 1 || row?.writer !== true) return empty(503);
    if (row.workspace !== workspace || !row.project) return empty(404);
    if (row.present !== false && (row.present !== true || row.valid !== true)) {
      return empty(503);
    }
    if (row.lines !== null && (!row.present || typeof row.lines !== 'string')) {
      return empty(503);
    }
    const credits: unknown = row.lines === null ? null : JSON.parse(row.lines);
    if (
      credits !== null &&
      (!Array.isArray(credits) ||
        credits.length > 20 ||
        !credits.every(validLine))
    ) {
      return empty(503);
    }
    const body = JSON.stringify({ credits });
    const hash = createHash('sha256')
      .update(JSON.stringify(['credits-v2', workspace, row.project, credits]))
      .digest('hex');
    const etag = `W/"${hash}"`;
    const responseHeaders = {
      ...headers,
      ETag: etag,
      'Content-Type': 'application/json',
    };
    if (ifNoneMatchMatches(request.headers.get('if-none-match'), etag)) {
      return new Response(null, { status: 304, headers: responseHeaders });
    }
    return new Response(head ? null : body, { headers: responseHeaders });
  } catch {
    return empty(503);
  }
}

export function GET(request: Request, context: Context) {
  return serve(request, context, false);
}

export function HEAD(request: Request, context: Context) {
  return serve(request, context, true);
}
