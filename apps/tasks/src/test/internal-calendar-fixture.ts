import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';

export const actorId = '10000000-0000-4000-8000-000000000001';
export const colleagueAccountId = '40000000-0000-4000-8000-000000000001';
const workspace = {
  id: ROOT_WORKSPACE_ID,
  name: 'Root fixture',
  personal: false,
  timezone: 'Asia/Ho_Chi_Minh',
  first_day_of_week: 'monday',
};

export function internalCalendarFixture({
  precedingMembers = 0,
  accessReadFails = false,
  member = true,
  rows = 1,
  creator = true,
  allowCalendar = true,
} = {}) {
  const actor = { user_id: actorId };
  const roster = Array.from({ length: precedingMembers }, (_, i) => ({
    user_id: `20000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
  }));
  if (member) roster.push(actor);
  const creatorId = creator ? actorId : '10000000-0000-4000-8000-000000000002';
  let taskReads = 0;
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    const q = url.searchParams;
    const path = url.pathname.split('/').at(-1);
    const selected = q.get('select');
    const json = (data: unknown) => Response.json(data);
    if (path === 'workspaces') {
      if (q.get('id') !== `eq.${ROOT_WORKSPACE_ID}`)
        throw new Error('Expected the resolved root workspace');
      if (selected?.includes('workspace_members')) {
        const embeds = Array.from(
          selected.matchAll(
            /(?:(\w+):)?(workspace_members)(!inner)?\((user_id)?\)/g
          ),
          ([, alias, relation, inner, field]) => ({
            key: alias || 'workspace_members',
            relation,
            inner: !!inner,
            field,
            members: roster,
          })
        );
        // PostgREST resolves each filter to the first matching name or alias.
        for (const [key, value] of q) {
          if (!key.endsWith('.user_id')) continue;
          const name = key.slice(0, -'.user_id'.length);
          const embed = embeds.find(
            (e) => e.key === name || e.relation === name
          );
          if (!embed || !value.startsWith('eq.'))
            throw new Error('Unexpected membership filter');
          embed.members = roster.filter((m) => m.user_id === value.slice(3));
        }
        if (embeds.some((e) => e.inner && !e.members.length))
          return Response.json(
            { code: 'PGRST116', message: 'No matching workspace' },
            { status: 406 }
          );
        return json({
          ...workspace,
          creator_id: creatorId,
          ...Object.fromEntries(
            embeds
              .filter((e) => e.field)
              .map((e) => [e.key, e.members.slice(0, 1000)])
          ),
        });
      }
      if (selected === 'creator_id') return json({ creator_id: creatorId });
      if (selected === 'personal,creator_id') {
        if (accessReadFails)
          return Response.json(
            { code: '57014', message: 'statement timeout' },
            { status: 500 }
          );
        return json([{ personal: false, creator_id: creatorId }]);
      }
    }
    if (
      path === 'workspace_members' &&
      q.get('ws_id') === `eq.${ROOT_WORKSPACE_ID}` &&
      q.get('user_id') === `eq.${actorId}`
    )
      return json(member ? [{ ...actor, type: 'MEMBER' }] : []);
    if (path === '_resolve_workspace_tier') return json('PRO');
    if (path === 'workspace_active_role_permissions')
      return json(allowCalendar ? ['manage_calendar'] : []);
    if (path === 'workspace_default_permissions') return json([]);
    if (path === 'has_workspace_permission') return json(allowCalendar);
    if (path === 'calendar_auth_tokens') return json([]);
    if (path === 'calendar_connections')
      return json(
        Array.from({ length: rows }, (_, i) => ({
          id: String(i),
          auth_token_id: colleagueAccountId,
          calendar_id: String(i),
          ws_id: ROOT_WORKSPACE_ID,
          is_enabled: true,
        }))
      );
    if (path === 'get_user_accessible_tasks') {
      const args = await request.json();
      if (args.p_ws_id !== ROOT_WORKSPACE_ID || args.p_user_id !== actorId)
        throw new Error('Unscoped tasks RPC');
      taskReads++;
      return json(
        Array.from({ length: rows }, (_, i) => ({
          task_id: `30000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
          task_name: 'Plan',
          task_list_id: null,
        }))
      );
    }
    if (path === 'task_user_scheduling_settings') return json([]);
    throw new Error(`Unexpected fixture query: ${path} ${selected}`);
  };
  return {
    fetch,
    get taskReads() {
      return taskReads;
    },
  };
}
