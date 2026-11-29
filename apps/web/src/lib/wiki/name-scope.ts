/**
 * Admin-backed request clients (CLI app sessions) mapped to their caller.
 * Their queries bypass `user_private_details` RLS, so Wiki display names are
 * limited to members of the route workspace when the caller is a member, and
 * to the caller alone otherwise. Both are never broader than the RLS rule (a
 * viewer reads their own name and names of users who share a workspace).
 */
export interface WikiDisplayNameScope {
  wsId: string;
  actorId: string;
  actorIsMember: boolean;
}

const adminBackedNameScopes = new WeakMap<object, WikiDisplayNameScope>();

export function scopeWikiDisplayNames(
  client: object,
  scope: WikiDisplayNameScope
) {
  adminBackedNameScopes.set(client, scope);
}

export function wikiDisplayNameScope(
  client: object
): WikiDisplayNameScope | undefined {
  return adminBackedNameScopes.get(client);
}
