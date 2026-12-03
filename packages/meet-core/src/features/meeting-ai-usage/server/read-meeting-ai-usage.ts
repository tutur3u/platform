import 'server-only';
import type {
  MeetAiMeetingUsage,
  MeetAiUsageBalance,
  MeetAiUsageResponse,
} from '@tuturuuu/internal-api/meet-ai-usage';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { MeetCallAccessError } from '../../call/lib/call-access';
import { meetAiSourceAuthority } from '../../live-assistant/server/meet-ai-credit-source';
import { resolveRoomAiPayer } from '../../live-assistant/server/meet-ai-settings';

type Meeting = { id: string; ws_id: string; creator_id: string };

/** One read sums at most this many usage rows; more marks the sum partial. */
// PostgREST caps responses at 1,000 rows. Reserve one to detect truncation.
export const MEETING_USAGE_ROW_LIMIT = 999;
const CREDIT_PACK_LIMIT = 1000;

const readFailed = () =>
  new MeetCallAccessError(
    503,
    'Meeting AI usage could not be read',
    'temporary_error_retry'
  );

function monthStart(now: Date) {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)
  ).toISOString();
}

/**
 * Reads the payer's current-period balance without creating one, so a
 * dashboard view never allocates credits or writes a transaction.
 */
async function readWorkspaceBalance(
  db: TypedSupabaseClient,
  workspaceId: string,
  now: Date
): Promise<MeetAiUsageBalance> {
  const tierResult = await db.rpc('_resolve_workspace_tier', {
    p_ws_id: workspaceId,
  });
  if (tierResult.error) throw readFailed();
  const tier = String(tierResult.data ?? 'FREE');
  if (tier === 'FREE') return { kind: 'per_person', tier };
  const [balance, packs] = await Promise.all([
    db
      .from('workspace_ai_credit_balances')
      .select('total_allocated, total_used, bonus_credits, period_end')
      .eq('ws_id', workspaceId)
      .is('user_id', null)
      .eq('period_start', monthStart(now))
      .maybeSingle(),
    db
      .from('workspace_credit_pack_purchases')
      .select('tokens_granted, tokens_remaining')
      .eq('ws_id', workspaceId)
      .in('status', ['active', 'canceled'])
      .gt('expires_at', now.toISOString())
      .limit(CREDIT_PACK_LIMIT),
  ]);
  if (balance.error || packs.error || packs.data.length === CREDIT_PACK_LIMIT)
    throw readFailed();
  if (!balance.data) return { kind: 'not_started', tier };
  const allocated =
    Number(balance.data.total_allocated ?? 0) +
    Number(balance.data.bonus_credits ?? 0);
  const used = Number(balance.data.total_used ?? 0);
  const granted = (packs.data ?? []).reduce(
    (sum, row) => sum + Number(row.tokens_granted ?? 0),
    0
  );
  const packRemaining = (packs.data ?? []).reduce(
    (sum, row) => sum + Number(row.tokens_remaining ?? 0),
    0
  );
  return {
    kind: 'credits',
    tier,
    periodEnd: balance.data.period_end ?? null,
    included: { allocated, used, remaining: allocated - used },
    purchased: { granted, remaining: packRemaining },
    remaining: allocated - used + packRemaining,
  };
}

/**
 * Sums this meeting's AI deductions on the paying workspace. The filter
 * starts at the meeting's creation so the (ws_id, created_at) index bounds
 * the read; meeting attribution lives in the row metadata.
 */
async function readMeetingUsage(
  db: TypedSupabaseClient,
  workspaceId: string,
  meetingId: string,
  since: string
): Promise<MeetAiMeetingUsage> {
  const { data, error } = await db
    .from('ai_credit_transactions')
    .select('amount, feature, input_tokens, output_tokens')
    .eq('ws_id', workspaceId)
    .gte('created_at', since)
    .eq('transaction_type', 'deduction')
    .eq('metadata->>meetingId', meetingId)
    .limit(MEETING_USAGE_ROW_LIMIT + 1);
  if (error) throw readFailed();
  const rows = data.slice(0, MEETING_USAGE_ROW_LIMIT);
  const features = new Map<string, { credits: number; requests: number }>();
  let credits = 0;
  let inputTokens = 0;
  let outputTokens = 0;
  for (const row of rows) {
    const spent = Math.abs(Number(row.amount ?? 0));
    credits += spent;
    inputTokens += Number(row.input_tokens ?? 0);
    outputTokens += Number(row.output_tokens ?? 0);
    const feature = row.feature ?? 'other';
    const entry = features.get(feature) ?? { credits: 0, requests: 0 };
    entry.credits += spent;
    entry.requests += 1;
    features.set(feature, entry);
  }
  return {
    credits,
    requests: rows.length,
    inputTokens,
    outputTokens,
    byFeature: Array.from(features, ([feature, entry]) => ({
      feature,
      ...entry,
    })).sort((a, b) => b.credits - a.credits),
    truncated: data.length > MEETING_USAGE_ROW_LIMIT,
  };
}

/**
 * Remaining credits for the meeting's payer and this meeting's usage. The
 * caller has already checked that the viewer hosts or administers the room.
 * A personal workspace's balance is shown only to that workspace's owner.
 */
export async function readMeetingAiUsage(
  meeting: Meeting,
  viewerId: string,
  now = new Date()
): Promise<MeetAiUsageResponse> {
  let payer: Awaited<ReturnType<typeof resolveRoomAiPayer>>;
  try {
    payer = await resolveRoomAiPayer(meeting);
  } catch (cause) {
    if (
      cause instanceof MeetCallAccessError &&
      cause.code === 'credit_source_revoked'
    )
      return { status: 'credit_source_revoked' };
    throw cause;
  }
  const db = await createAdminClient({ noCookie: true });
  const workspace = await db
    .from('workspaces')
    .select('name, personal, creator_id')
    .eq('id', payer.workspaceId)
    .maybeSingle();
  if (workspace.error || !workspace.data) throw readFailed();
  const personal = workspace.data.personal === true;
  const ownsPayer = workspace.data.creator_id === viewerId;
  const sourceKind = payer.sourceKind ?? 'host_workspace';
  if (personal && !ownsPayer)
    return {
      status: 'ok',
      payer: { sourceKind, workspaceName: null, personal },
      balance: { kind: 'personal_hidden' },
      meeting: null,
    };
  if (
    payer.workspaceId !== meeting.ws_id &&
    !ownsPayer &&
    !(await meetAiSourceAuthority.canAdministerCredits(
      viewerId,
      payer.workspaceId
    ))
  )
    throw new MeetCallAccessError(403, 'Credit source access denied');

  const meetingRow = await db
    .from('workspace_meetings')
    .select('created_at')
    .eq('id', meeting.id)
    .eq('ws_id', meeting.ws_id)
    .maybeSingle();
  if (meetingRow.error || !meetingRow.data) throw readFailed();

  const [balance, usage] = await Promise.all([
    sourceKind === 'workspace_key'
      ? ({ kind: 'workspace_key' } as const)
      : readWorkspaceBalance(db, payer.workspaceId, now),
    readMeetingUsage(
      db,
      payer.workspaceId,
      meeting.id,
      meetingRow.data.created_at
    ),
  ]);
  return {
    status: 'ok',
    payer: {
      sourceKind,
      workspaceName: workspace.data.name ?? null,
      personal,
    },
    balance,
    meeting: usage,
  };
}
