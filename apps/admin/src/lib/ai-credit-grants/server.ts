import 'server-only';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import type { PermissionId } from '@tuturuuu/types';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import { NextResponse } from 'next/server';
import { authorizeInfrastructureAdminRequest } from '@/lib/infrastructure-admin-access';
import type { PrivateRpcTransport } from './service';
import type { GrantMember } from './target';

/**
 * Granting AI credits requires root-workspace MEMBER plus
 * manage_workspace_roles, the strictest platform-admin billing permission.
 * private.grant_workspace_ai_credits re-checks root membership.
 */
export const AI_CREDIT_GRANT_PERMISSION = 'manage_workspace_roles' as const;

/**
 * A stored root MEMBER row, the same check the SQL function makes. The shared
 * permission helper also treats the root creator as a member, which is not
 * enough to move credits. A lookup error counts as no membership.
 */
export async function hasStoredRootMembership(
  sbAdmin: TypedSupabaseClient,
  userId: string
) {
  const { data, error } = await sbAdmin
    .from('workspace_members')
    .select('user_id')
    .eq('ws_id', ROOT_WORKSPACE_ID)
    .eq('user_id', userId)
    .eq('type', 'MEMBER')
    .maybeSingle();
  return !error && data !== null;
}

/** Whether to show the grants page in navigation: the page's own predicate. */
export async function canGrantAiCredits(
  userId: string,
  permissions: { containsPermission: (permission: PermissionId) => boolean }
) {
  if (!permissions.containsPermission(AI_CREDIT_GRANT_PERMISSION)) return false;
  const sbAdmin: TypedSupabaseClient = await createAdminClient({
    noCookie: true,
  });
  return hasStoredRootMembership(sbAdmin, userId);
}

export async function authorizeAiCreditGrantRequest(request?: Request) {
  const auth = await authorizeInfrastructureAdminRequest(
    AI_CREDIT_GRANT_PERMISSION,
    true,
    request
  );
  if (!auth.ok) return auth;
  if (!(await hasStoredRootMembership(auth.sbAdmin, auth.user.id))) {
    return {
      ok: false as const,
      response: NextResponse.json(
        { error: 'Infrastructure permission required' },
        { status: 403 }
      ),
    };
  }
  return auth;
}

export function privateTransport(
  sbAdmin: TypedSupabaseClient
): PrivateRpcTransport {
  return (
    sbAdmin as unknown as { schema(name: string): PrivateRpcTransport }
  ).schema('private');
}

export interface WorkspaceOption {
  id: string;
  name: string | null;
  handle: string | null;
  personal: boolean;
  creator_id: string | null;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const WORKSPACE_COLUMNS = 'id, name, handle, personal, creator_id';
const ROOT_ALIASES = new Set(['root', 'internal', ROOT_WORKSPACE_ID]);

/** Drops LIKE wildcards and PostgREST filter syntax characters. */
export function toWorkspaceSearchPattern(query: string) {
  const cleaned = query
    .slice(0, 100)
    .replace(/[,()*:"\\%_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned ? `%${cleaned}%` : null;
}

export async function searchWorkspaces(
  sbAdmin: TypedSupabaseClient,
  query: string
): Promise<WorkspaceOption[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const columns = WORKSPACE_COLUMNS;

  if (ROOT_ALIASES.has(trimmed.toLowerCase()) || UUID_PATTERN.test(trimmed)) {
    const id = UUID_PATTERN.test(trimmed) ? trimmed : ROOT_WORKSPACE_ID;
    const { data } = await sbAdmin
      .from('workspaces')
      .select(columns)
      .eq('id', id)
      .limit(1);
    return data ?? [];
  }

  const pattern = toWorkspaceSearchPattern(trimmed);
  if (!pattern) return [];
  const { data, error } = await sbAdmin
    .from('workspaces')
    .select(columns)
    .or(`name.ilike.${pattern},handle.ilike.${pattern}`)
    .not('deleted', 'is', true)
    .order('personal', { ascending: true })
    .order('name', { ascending: true })
    .limit(20);
  if (error) throw error;
  return data ?? [];
}

export async function getWorkspace(
  sbAdmin: TypedSupabaseClient,
  wsId: string
): Promise<WorkspaceOption | null> {
  if (!UUID_PATTERN.test(wsId)) return null;
  const { data } = await sbAdmin
    .from('workspaces')
    .select(WORKSPACE_COLUMNS)
    .eq('id', wsId)
    .maybeSingle();
  return data;
}

export interface WorkspaceCreditBalance {
  id: string;
  period_start: string;
  period_end: string;
  total_allocated: number;
  bonus_credits: number;
  total_used: number;
}

const BALANCE_COLUMNS =
  'id, period_start, period_end, total_allocated, bonus_credits, total_used';

/**
 * The current-period balance a grant would land in: the workspace-scoped row,
 * or with userId the member's user-scoped FREE row.
 */
export async function getCurrentWorkspaceBalance(
  sbAdmin: TypedSupabaseClient,
  wsId: string,
  userId?: string
): Promise<WorkspaceCreditBalance | null> {
  const scoped = sbAdmin
    .from('workspace_ai_credit_balances')
    .select(BALANCE_COLUMNS);
  const { data, error } = await (
    userId
      ? scoped.eq('user_id', userId).is('ws_id', null)
      : scoped.eq('ws_id', wsId).is('user_id', null)
  )
    .lte('period_start', new Date().toISOString())
    .gt('period_end', new Date().toISOString())
    .order('period_start', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return {
    ...data,
    total_allocated: Number(data.total_allocated),
    bonus_credits: Number(data.bonus_credits),
    total_used: Number(data.total_used),
  };
}

/** get_or_create_credit_balance opens calendar-month periods in UTC. */
export function currentPeriodEnd(now = new Date()) {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)
  ).toISOString();
}

export interface LedgerEntry {
  id: string;
  transaction_type: string;
  amount: number;
  feature: string | null;
  created_at: string;
  reason: string | null;
}

export async function getRecentLedger(
  sbAdmin: TypedSupabaseClient,
  wsId: string,
  limit = 20
): Promise<LedgerEntry[]> {
  const { data, error } = await sbAdmin
    .from('ai_credit_transactions')
    .select('id, transaction_type, amount, feature, created_at, metadata')
    .eq('ws_id', wsId)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return (data ?? []).map(({ metadata, ...entry }) => {
    const fields =
      metadata && typeof metadata === 'object' && !Array.isArray(metadata)
        ? metadata
        : null;
    // Grants record a neutral description; the operator's reason stays private.
    const reason = fields ? (fields.reason ?? fields.description) : null;
    return {
      ...entry,
      amount: Number(entry.amount),
      reason: typeof reason === 'string' ? reason : null,
    };
  });
}

export async function getUserNames(
  sbAdmin: TypedSupabaseClient,
  userIds: string[]
) {
  const ids = [...new Set(userIds)];
  if (ids.length === 0) return new Map<string, string>();
  const { data } = await sbAdmin
    .from('users')
    .select('id, display_name')
    .in('id', ids);
  return new Map(
    (data ?? []).map((user) => [user.id, user.display_name ?? user.id])
  );
}

/** Members the picker shows at once; search narrows the rest server-side. */
export const MEMBER_PICKER_LIMIT = 100;

type MemberRow = {
  users: { id: string; display_name: string | null; handle: string | null };
};

function toGrantMember({ users }: MemberRow): GrantMember {
  return { id: users.id, name: users.display_name, handle: users.handle };
}

function membersQuery(sbAdmin: TypedSupabaseClient, wsId: string) {
  // Guests cannot receive grants: only stored MEMBER rows are listed.
  return sbAdmin
    .from('workspace_members')
    .select('users!inner(id, display_name, handle)')
    .eq('ws_id', wsId)
    .eq('type', 'MEMBER');
}

/** MEMBER-type members matching the search, oldest first. */
export async function searchWorkspaceMembers(
  sbAdmin: TypedSupabaseClient,
  wsId: string,
  query: string
): Promise<GrantMember[]> {
  let request = membersQuery(sbAdmin, wsId);
  const pattern = toWorkspaceSearchPattern(query);
  if (pattern) {
    request = request.or(
      `display_name.ilike.${pattern},handle.ilike.${pattern}`,
      { referencedTable: 'users' }
    );
  }
  const { data, error } = await request
    .order('created_at', { ascending: true })
    .limit(MEMBER_PICKER_LIMIT);
  if (error) throw error;
  return ((data ?? []) as MemberRow[]).map(toGrantMember);
}

/** One MEMBER-type member, or null when the user is not one. */
export async function getWorkspaceMember(
  sbAdmin: TypedSupabaseClient,
  wsId: string,
  userId: string
): Promise<GrantMember | null> {
  if (!UUID_PATTERN.test(userId)) return null;
  const { data, error } = await membersQuery(sbAdmin, wsId)
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw error;
  return data ? toGrantMember(data as MemberRow) : null;
}
