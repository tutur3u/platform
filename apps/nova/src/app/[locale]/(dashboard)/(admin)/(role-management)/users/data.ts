import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import type { PlatformUser, User, UserPrivateDetails } from '@tuturuuu/types';
import { escapeLikePattern } from '@tuturuuu/utils/search-helper';
import {
  firstParam,
  isPastLastRow,
  type ListSearchParam,
  parseListPage,
} from '@/lib/list-query';

export type NovaUserRow = Pick<User, 'id' | 'display_name' | 'avatar_url'> &
  Pick<
    PlatformUser,
    | 'allow_challenge_management'
    | 'allow_manage_all_challenges'
    | 'allow_role_management'
    | 'created_at'
    | 'enabled'
  > &
  Pick<UserPrivateDetails, 'email'> & { team_name: string[] };

export type UserSearchParams = Partial<
  Record<'q' | 'page' | 'pageSize' | 'role' | 'enabled', ListSearchParam>
>;

/**
 * Search matches read per field. The ids of both fields go into the list
 * request's URL, which must stay below the 8 KB that proxies accept: 100 ids
 * take about 4 KB. A broader search shows the first matches.
 */
const MAX_SEARCH_MATCHES = 50;

/** Accounts of Nova users whose name or email contains `search`. */
async function findNovaUserIds(sbAdmin: TypedSupabaseClient, search: string) {
  const pattern = `%${escapeLikePattern(search)}%`;
  const [byEmail, byName] = await Promise.all([
    sbAdmin
      .from('user_private_details')
      .select('user_id')
      .contains('services', ['NOVA'])
      .ilike('email', pattern)
      .order('user_id')
      .limit(MAX_SEARCH_MATCHES),
    sbAdmin
      .from('users')
      .select('id, user_private_details!inner(user_id)')
      .contains('user_private_details.services', ['NOVA'])
      .ilike('display_name', pattern)
      .order('id')
      .limit(MAX_SEARCH_MATCHES),
  ]);
  if (byEmail.error) throw byEmail.error;
  if (byName.error) throw byName.error;

  return [
    ...new Set([
      ...(byEmail.data ?? []).map(({ user_id }) => user_id),
      ...(byName.data ?? []).map(({ id }) => id),
    ]),
  ];
}

async function getTeamNames(sbAdmin: TypedSupabaseClient, userIds: string[]) {
  const names = new Map<string, string[]>();
  if (userIds.length === 0) return names;

  const members = await sbAdmin
    .schema('private')
    .from('nova_team_members')
    .select('user_id, team_id')
    .in('user_id', userIds);
  if (members.error) throw members.error;

  const teamIds = [...new Set(members.data.map(({ team_id }) => team_id))];
  if (teamIds.length === 0) return names;

  const teams = await sbAdmin
    .schema('private')
    .from('nova_teams')
    .select('id, name')
    .in('id', teamIds);
  if (teams.error) throw teams.error;

  const nameById = new Map<string, string>(
    teams.data.map(({ id, name }) => [id, name])
  );
  for (const { user_id, team_id } of members.data) {
    const name = nameById.get(team_id);
    if (name) names.set(user_id, [...(names.get(user_id) ?? []), name]);
  }
  return names;
}

/**
 * One page of Nova users with their platform role, newest role first. Callers
 * check the role manager first: the admin client bypasses row-level security.
 * A failed read throws, so it never looks like an empty list.
 */
export async function getNovaUsers(
  sbAdmin: TypedSupabaseClient,
  params: UserSearchParams
): Promise<{ users: NovaUserRow[]; count: number }> {
  const q = firstParam(params.q);
  const role = firstParam(params.role);
  const enabled = firstParam(params.enabled);
  const { page, pageSize } = parseListPage(params);

  let query = sbAdmin
    .from('platform_user_roles')
    .select(
      `enabled, allow_challenge_management, allow_manage_all_challenges,
      allow_role_management, created_at,
      ...users!inner(id, display_name, avatar_url,
        ...user_private_details!inner(email))`,
      { count: 'exact' }
    )
    .contains('users.user_private_details.services', ['NOVA'])
    .order('created_at', { ascending: false })
    .order('user_id');

  if (q) {
    const userIds = await findNovaUserIds(sbAdmin, q);
    if (userIds.length === 0) return { users: [], count: 0 };
    query = query.in('user_id', userIds);
  }

  if (role === 'admin') query = query.eq('allow_role_management', true);
  else if (role === 'global_manager')
    query = query.eq('allow_manage_all_challenges', true);
  else if (role === 'challenge_manager')
    query = query.eq('allow_challenge_management', true);
  else if (role && role !== 'all')
    query = query
      .eq('allow_challenge_management', false)
      .eq('allow_manage_all_challenges', false)
      .eq('allow_role_management', false);

  if (enabled) query = query.eq('enabled', enabled === 'true');

  const start = (page - 1) * pageSize;
  const { data, error, count } = await query.range(start, start + pageSize - 1);
  if (isPastLastRow(error)) return { users: [], count: 0 };
  if (error) throw error;

  const rows = (data ?? []) as unknown as Omit<NovaUserRow, 'team_name'>[];
  const teamNames = await getTeamNames(
    sbAdmin,
    rows.map(({ id }) => id)
  );
  return {
    users: rows.map((row) => ({
      ...row,
      team_name: teamNames.get(row.id) ?? [],
    })),
    count: count ?? 0,
  };
}
