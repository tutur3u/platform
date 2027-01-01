import { desktopSession } from '@/lib/desktop/provider-session';
/**
 * Whether anything was sent along. A server may hand over a stream for an empty
 * request too, so only reading tells. The first byte is enough.
 */
async function hasContent({ body }: Request): Promise<boolean> {
  const reader = body?.getReader();
  if (!reader) return false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return false;
    if (value.byteLength > 0) {
      void reader.cancel().catch(() => undefined);
      return true;
    }
  }
}

async function decide(request: Request) {
  if (process.env.DESKTOP_CANARY_ACCESS_ENABLED !== 'true') return 404;
  if (
    request.method !== 'POST' ||
    new URL(request.url).search ||
    (await hasContent(request))
  )
    return 403;
  const session = await desktopSession(request, true);
  if (typeof session === 'number') return session;
  const { data, error } = await session.db.rpc('canary_access_v2', {
    p_user_id: session.userId,
    p_tenant: process.env.TUTURUUU_AZURE_TENANT_ID ?? null,
  });
  if (error || typeof data !== 'boolean') return 503;
  if (!session.valid()) return 401;
  return data ? 204 : 403;
}
/** Answers with a bare status. The reason for a refusal is never told. */
export async function POST(request: Request) {
  const status = await decide(request).catch(() => 503);
  return new Response(null, {
    status,
    headers: { 'Cache-Control': 'private, no-store' },
  });
}
