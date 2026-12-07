import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { connection, NextResponse } from 'next/server';
import { z } from 'zod';
import { withSessionAuth } from '@/lib/api-auth';
import { loadMemberMeetings } from './member-meetings';

const headers = { 'Cache-Control': 'private, no-store' };

/** Pages are 1-based; the cap keeps the row offset below 100,000. */
const MAX_MEETINGS_PAGE = 1000;

const QuerySchema = z.object({
  filter: z.enum(['upcoming', 'past']).default('upcoming'),
  page: z.coerce.number().int().min(1).max(MAX_MEETINGS_PAGE).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
});

/**
 * Meetings of every workspace the caller is a MEMBER of. The Meet app session
 * resolves to an admin client, so the loader scopes every read to the caller's
 * MEMBER workspaces explicitly.
 */
export const GET = withSessionAuth(
  async (request, { user, supabase }) => {
    await connection();
    try {
      const parsed = QuerySchema.safeParse(
        Object.fromEntries(new URL(request.url).searchParams)
      );
      if (!parsed.success) {
        return NextResponse.json(
          { error: 'Invalid meetings query' },
          { status: 400, headers }
        );
      }
      const { filter, page, pageSize } = parsed.data;

      const result = await loadMemberMeetings({
        admin: await createAdminClient({ noCookie: true }),
        db: supabase,
        filter,
        page,
        pageSize,
        userId: user.id,
      });
      if (!result.ok) {
        return NextResponse.json(
          {
            error:
              result.reason === 'memberships'
                ? 'Failed to verify workspace access'
                : 'Failed to fetch meetings',
          },
          { status: 500, headers }
        );
      }

      return NextResponse.json(
        {
          filter,
          meetings: result.meetings,
          page,
          pageSize,
          totalCount: result.totalCount,
        },
        { headers }
      );
    } catch (error) {
      console.error('Error in member meetings API:', error);
      return NextResponse.json(
        { error: 'Internal server error' },
        { status: 500, headers }
      );
    }
  },
  {
    allowAppSessionAuth: { targetApp: 'meet' },
    rateLimit: { windowMs: 60_000, maxRequests: 120 },
  }
);
