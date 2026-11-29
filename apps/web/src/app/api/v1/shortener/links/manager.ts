import { verifyCliAccessToken } from '@tuturuuu/auth/cli-session';
import {
  shortLinkCreate,
  shortLinkDelete,
  shortLinkSearch,
  shortLinkSlug,
  shortLinkUpdate,
} from '@tuturuuu/internal-api/shortener-links';
import { resolveAuthenticatedSessionUser } from '@tuturuuu/supabase/next/auth-session-user';
import {
  createAdminClient,
  createClient,
} from '@tuturuuu/supabase/next/server';
import type { Database, Json } from '@tuturuuu/types';
import { readBoundedText } from '@tuturuuu/utils/app-switch-rum-ingest';
import { customAlphabet } from 'nanoid';
import { connection } from 'next/server';
import { z } from 'zod';

const randomSlug = customAlphabet('0123456789abcdefghijklmnopqrstuvwxyz', 10);
const headers = { 'Cache-Control': 'private, no-store' };
const errors: Record<string, readonly [string, number]> = {
  '22023': ['invalid_input', 400],
  '23505': ['slug_taken', 409],
  '40001': ['concurrent_change', 409],
  '42501': ['forbidden', 403],
  '55000': ['force_protected_required', 409],
  P0002: ['not_found', 404],
};

function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers });
}

function failure(error: string, status: number) {
  return json({ error }, status);
}

async function readBody(request: Request): Promise<unknown> {
  const body = await readBoundedText(request, 32_768, 3000);
  if (!body.ok) return null;
  try {
    return JSON.parse(body.text);
  } catch {
    return null;
  }
}

type Operation = 'list' | 'get' | 'stats' | 'create' | 'update' | 'delete';
type Params = Promise<{ linkId: string }>;
type Input = Record<string, string | number | boolean | undefined>;

// The manager RPC exchanges JSON and is owned by the Shortener migration.
type ShortenerDatabase = Omit<Database, 'private'> & {
  private: Omit<Database['private'], 'Functions'> & {
    Functions: Database['private']['Functions'] & {
      manage_platform_shortener_links: {
        Args: { p_actor_id: string; p_action: string; p_input: Json };
        Returns: Json;
      };
    };
  };
};

async function run(
  request: Request,
  operation: Operation,
  readInput: () => Promise<Input | null>
) {
  await connection();
  try {
    const authorization = request.headers.get('authorization');
    let actorId: string;
    if (authorization !== null) {
      const token = authorization.match(/^Bearer (ttr_app_\S+)$/i)?.[1];
      if (!token) return failure('unauthenticated', 401);
      const session = verifyCliAccessToken(token);
      if (!session.ok || session.claims.origin_app !== 'cli')
        return failure('unauthenticated', 401);
      actorId = session.claims.sub;
    } else {
      const { user, authError } = await resolveAuthenticatedSessionUser(
        await createClient(request)
      );
      if (authError || !user?.id) return failure('unauthenticated', 401);
      actorId = user.id;
      if (
        request.method !== 'GET' &&
        request.method !== 'HEAD' &&
        request.headers.get('origin') !== new URL(request.url).origin
      ) {
        return failure('forbidden', 403);
      }
    }

    const input = await readInput();
    const admin = await createAdminClient<ShortenerDatabase>({
      noCookie: true,
      auditActorId: actorId,
    });
    // Even malformed authenticated requests pass the database's live role and
    // suspension check before receiving a validation error.
    const { data, error } = await admin
      .schema('private')
      .rpc('manage_platform_shortener_links', {
        p_actor_id: actorId,
        p_action: input ? operation : 'invalid',
        p_input: input ?? {},
      });
    if (error) {
      const mapped = errors[error.code];
      if (mapped) return failure(...mapped);
      console.error('Shortener manager database operation failed');
      return failure('unavailable', 500);
    }

    if (operation === 'delete' && !request.body)
      return new Response(null, { status: 204, headers });
    const created =
      operation === 'create' &&
      data &&
      typeof data === 'object' &&
      'created' in data &&
      data.created === true;
    if (
      operation === 'create' &&
      !authorization &&
      data &&
      typeof data === 'object' &&
      'link' in data
    ) {
      return json(data.link, created ? 201 : 200);
    }
    return json(data, created ? 201 : 200);
  } catch {
    console.error('Shortener manager operation failed');
    return failure('unavailable', 500);
  }
}

export function listLinks(request: Request) {
  return run(request, 'list', async () => {
    const query = new URL(request.url).searchParams;
    const parsed = z
      .object({
        id: z.uuid().optional(),
        search: shortLinkSearch.optional(),
      })
      .safeParse({
        id: query.get('after') ?? undefined,
        search: query.get('search') ?? undefined,
      });
    return parsed.success ? parsed.data : null;
  });
}

export function createLink(request: Request) {
  return run(request, 'create', async () => {
    const parsed = shortLinkCreate.safeParse(await readBody(request));
    if (!parsed.success) return null;
    const { slug, customSlug, url, expires, ...options } = parsed.data;
    return {
      ...options,
      slug: slug ?? customSlug ?? randomSlug(),
      url,
      domain: new URL(url).hostname,
      expiresAt: typeof expires === 'string' ? expires : undefined,
      expiresInSeconds: typeof expires === 'number' ? expires : undefined,
    };
  });
}

export function getLink(request: Request, params: Params) {
  const operation =
    new URL(request.url).searchParams.get('view') === 'stats' ? 'stats' : 'get';
  return run(request, operation, async () => {
    const slug = shortLinkSlug.safeParse((await params).linkId);
    return slug.success ? { slug: slug.data } : null;
  });
}

export function updateLink(request: Request, params: Params) {
  return run(request, 'update', async () => {
    const slug = shortLinkSlug.safeParse((await params).linkId);
    const payload = shortLinkUpdate.safeParse(await readBody(request));
    if (!slug.success || !payload.success) return null;
    return {
      slug: slug.data,
      ...payload.data,
      domain: payload.data.url ? new URL(payload.data.url).hostname : undefined,
    };
  });
}

export function deleteLink(request: Request, params: Params) {
  return run(request, 'delete', async () => {
    const { linkId } = await params;
    // Existing same-origin browser callers delete UUID-addressed links.
    if (!request.body && !request.headers.has('authorization')) {
      const id = z.uuid().safeParse(linkId);
      return id.success ? { id: id.data, yes: true } : null;
    }

    const slug = shortLinkSlug.safeParse(linkId);
    const payload = shortLinkDelete.safeParse(await readBody(request));
    return slug.success && payload.success
      ? { slug: slug.data, ...payload.data }
      : null;
  });
}
