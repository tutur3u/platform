import { MAX_SEARCH_LENGTH } from '@tuturuuu/utils/constants';
import type { NextRequest } from 'next/server';
import { connection, NextResponse } from 'next/server';
import { z } from 'zod';
import { getAiCreditGrantLimits } from '@/lib/ai-credit-grants/config';
import {
  authorizeAiCreditGrantRequest,
  privateTransport,
} from '@/lib/ai-credit-grants/server';
import {
  type AiCreditGrantErrorCode,
  grantWorkspaceAiCredits,
} from '@/lib/ai-credit-grants/service';
import { authorizeAiCreditsAdminRequest } from '../access';

export async function GET(req: NextRequest) {
  await connection();

  try {
    const auth = await authorizeAiCreditsAdminRequest();
    if (!auth.ok) return auth.response;

    const searchParams = req.nextUrl.searchParams;
    const page = Math.max(1, Number(searchParams.get('page') ?? 1));
    const limit = Math.min(
      100,
      Math.max(1, Number(searchParams.get('limit') ?? 50))
    );
    const search = searchParams.get('search');
    const scopeFilter = searchParams.get('scope'); // 'user' | 'workspace'

    const { sbAdmin } = auth;
    const periodStart = new Date();
    periodStart.setUTCDate(1);
    periodStart.setUTCHours(0, 0, 0, 0);

    let query = sbAdmin
      .from('workspace_ai_credit_balances')
      .select('*', { count: 'exact' })
      .eq('period_start', periodStart.toISOString());

    if (search) {
      query = query.or(`ws_id.eq.${search},user_id.eq.${search}`);
    }

    if (scopeFilter === 'user') {
      query = query.not('user_id', 'is', null) as typeof query;
    } else if (scopeFilter === 'workspace') {
      query = query.not('ws_id', 'is', null) as typeof query;
    }

    const from = (page - 1) * limit;
    const to = from + limit - 1;

    const { data, error, count } = await query
      .order('total_used', { ascending: false })
      .range(from, to);

    if (error) {
      return NextResponse.json(
        { error: 'Failed to fetch balances' },
        { status: 500 }
      );
    }

    // Enrich with workspace names and user details
    const wsIds = (data ?? []).map((b) => b.ws_id).filter(Boolean) as string[];
    const userIds = (data ?? [])
      .map((b) => b.user_id)
      .filter(Boolean) as string[];

    const [wsResult, userResult] = await Promise.all([
      wsIds.length > 0
        ? sbAdmin.from('workspaces').select('id, name').in('id', wsIds)
        : { data: [] },
      userIds.length > 0
        ? sbAdmin
            .from('users')
            .select('id, display_name, avatar_url')
            .in('id', userIds)
        : { data: [] },
    ]);

    const wsMap = new Map(
      (wsResult.data ?? []).map((w: { id: string; name: string | null }) => [
        w.id,
        w,
      ])
    );
    const userMap = new Map(
      (userResult.data ?? []).map(
        (u: {
          id: string;
          display_name: string | null;
          avatar_url: string | null;
        }) => [u.id, u]
      )
    );

    // Count members for workspaces
    const memberCounts = new Map<string, number>();
    if (wsIds.length > 0) {
      const { data: memberData } = await sbAdmin
        .from('workspace_members')
        .select('ws_id')
        .in('ws_id', wsIds);
      for (const m of memberData ?? []) {
        memberCounts.set(m.ws_id, (memberCounts.get(m.ws_id) ?? 0) + 1);
      }
    }

    const enriched = (data ?? []).map((balance) => ({
      ...balance,
      scope: balance.user_id ? 'user' : 'workspace',
      workspace: balance.ws_id
        ? {
            id: balance.ws_id,
            name: wsMap.get(balance.ws_id)?.name ?? null,
            member_count: memberCounts.get(balance.ws_id) ?? 0,
          }
        : null,
      user: balance.user_id
        ? {
            id: balance.user_id,
            display_name: userMap.get(balance.user_id)?.display_name ?? null,
            avatar_url: userMap.get(balance.user_id)?.avatar_url ?? null,
          }
        : null,
    }));

    return NextResponse.json({
      data: enriched,
      pagination: { page, limit, total: count ?? 0 },
    });
  } catch (error) {
    console.error('Error in balances GET:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

/**
 * request_id is the idempotency key: a retry with the same id and payload
 * replays the recorded grant instead of adding credits again.
 */
const bonusSchema = z.object({
  balance_id: z.guid(),
  /**
   * The amount as a decimal string ("12.5"), validated lexically so no
   * precision is lost to JSON number parsing.
   */
  amount: z.string().max(32),
  reason: z.string().max(MAX_SEARCH_LENGTH).optional(),
  request_id: z.guid(),
  confirm_large: z.boolean().optional(),
});

const GRANT_ERROR_STATUS: Record<AiCreditGrantErrorCode, number> = {
  invalid: 400,
  over_cap: 400,
  confirmation_required: 400,
  free_tier: 409,
  paid_member: 409,
  not_member: 404,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  unavailable: 503,
  failed: 500,
};

export async function POST(req: Request) {
  try {
    const auth = await authorizeAiCreditGrantRequest();
    if (!auth.ok) return auth.response;

    const body = await req.json().catch(() => null);
    const parsed = bonusSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid payload', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const reason = parsed.data.reason?.trim();
    const result = await grantWorkspaceAiCredits({
      transport: privateTransport(auth.sbAdmin),
      actorId: auth.user.id,
      balanceId: parsed.data.balance_id,
      limits: getAiCreditGrantLimits(),
      input: {
        requestId: parsed.data.request_id,
        // The exact balance is the target; the database resolves its scope.
        wsId: null,
        amount: parsed.data.amount,
        reason: reason && reason.length >= 3 ? reason : 'Admin bonus',
        confirmLarge: parsed.data.confirm_large,
      },
    });

    if (result.status === 'error') {
      return NextResponse.json(
        { error: 'Failed to add bonus credits', code: result.code },
        { status: GRANT_ERROR_STATUS[result.code] }
      );
    }

    return NextResponse.json({
      success: true,
      bonusAdded: result.grant.amount,
    });
  } catch (error) {
    console.error('Error in balances POST:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
