import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { NextResponse } from 'next/server';
import { withSessionAuth } from '@/lib/api-auth';

const MOST_CHATS = 50;

/** The newest chats only. Null without a `limit`: all of them, as before. */
function readLimit(params: URLSearchParams) {
  const limits = params.getAll('limit');
  if (limits.length === 0) return null;
  const [limit = ''] = limits;
  const isValid =
    limits.length === 1 &&
    /^[1-9]\d?$/.test(limit) &&
    Number(limit) <= MOST_CHATS;
  return isValid ? Number(limit) : ('invalid' as const);
}

export const GET = withSessionAuth(
  async (request, { user }) => {
    try {
      const limit = readLimit(new URL(request.url).searchParams);
      if (limit === 'invalid') {
        return NextResponse.json({ message: 'Invalid limit' }, { status: 400 });
      }

      const chats = (await createAdminClient({ noCookie: true }))
        .from('ai_chats')
        .select('id, title, created_at, pinned, is_public, model')
        .eq('creator_id', user.id)
        .order('created_at', { ascending: false });
      const { data, error } = await (limit === null
        ? chats
        : chats.limit(limit));

      if (error) {
        return NextResponse.json(
          { message: 'Failed to load chats' },
          { status: 500 }
        );
      }

      return NextResponse.json(data ?? []);
    } catch (error) {
      console.error('Unexpected AI chats list error:', error);
      return NextResponse.json(
        { message: 'Internal server error' },
        { status: 500 }
      );
    }
  },
  { allowAppSessionAuth: true }
);
