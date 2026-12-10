export function workspaceMembershipProjection(url, userId) {
  const select = url.searchParams.get('select') ?? '';
  if (select.includes('actor_membership:workspace_members')) {
    return {
      actor_membership:
        url.searchParams.get('actor_membership.user_id') === `eq.${userId}`
          ? [{ user_id: userId }]
          : [],
    };
  }
  return select.includes('workspace_members!inner(')
    ? { workspace_members: [{ user_id: userId }] }
    : {};
}
