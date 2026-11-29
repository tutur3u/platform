import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { buildPostgrestIlikeOrFilter } from '@tuturuuu/utils/postgrest-filter';
import { connection, type NextRequest } from 'next/server';
import { z } from 'zod';
import { platformAdminResponse as json } from '@/lib/platform-admin-api';
import { checkRateLimitRedis } from '@/lib/rate-limit';

const maxResults = 20;
const rateLimit = { maxRequests: 30, windowMs: 60_000 };
const searchText = z
  .string()
  .trim()
  .min(3)
  .max(160)
  .refine((text) => !text.includes('*') && !/\p{Cc}/u.test(text));

export async function searchPeople(request: NextRequest, actorId: string) {
  await connection();
  const search = searchText.safeParse(
    request.nextUrl.searchParams.get('query')
  );
  if (!search.success) return json({ error: 'invalid_input' }, 400);

  const limit = await checkRateLimitRedis(
    `meet:event-room-people:${actorId}`,
    rateLimit,
    { failClosed: true }
  );
  if (limit.unavailable) return json({ error: 'unavailable' }, 503);
  if (!limit.allowed) {
    const response = json({ error: 'rate_limited' }, 429);
    const seconds = Math.max(1, limit.reset - Math.floor(Date.now() / 1000));
    response.headers.set('Retry-After', String(seconds));
    return response;
  }

  const db = await createAdminClient({ noCookie: true });
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(3000)]);
  const accounts = () =>
    db
      .from('user_private_details')
      .select('user_id,email,users!inner(display_name)')
      .not('deleted', 'is', true)
      .order('user_id')
      .limit(maxResults)
      .abortSignal(signal);
  const [byEmail, byName] = await Promise.all([
    accounts().or(buildPostgrestIlikeOrFilter(['email'], search.data)),
    accounts().or(buildPostgrestIlikeOrFilter(['display_name'], search.data), {
      referencedTable: 'users',
    }),
  ]);
  if (byEmail.error || byName.error) return json({ error: 'unavailable' }, 503);

  const accountsById = new Map(
    [...byEmail.data, ...byName.data].map((account) => [
      account.user_id,
      account,
    ])
  );
  const people = [...accountsById.values()]
    .slice(0, maxResults)
    .map((account) => ({
      id: account.user_id,
      displayName: account.users.display_name,
      email: account.email,
    }));
  return json({ people });
}
