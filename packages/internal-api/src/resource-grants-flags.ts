import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import {
  RESOURCE_GRANT_TYPE_FLAGS,
  type ResourceGrantType,
} from './resource-grants';

/**
 * Owner-workspace feature flags for workspace resource grants. A grant counts
 * only while its owner workspace has the resource type's flag (a workspace
 * secret) set to `true`. A missing, other-valued or unreadable flag counts as
 * off, so a lookup failure never widens access.
 */

export interface ResourceGrantOwnerRef {
  wsId: string;
  resourceType: string;
}

export function resourceGrantOwnerKey(wsId: string, resourceType: string) {
  return `${wsId}:${resourceType}`;
}

function flagName(resourceType: string) {
  return Object.hasOwn(RESOURCE_GRANT_TYPE_FLAGS, resourceType)
    ? RESOURCE_GRANT_TYPE_FLAGS[resourceType as ResourceGrantType]
    : null;
}

/** Keys (`resourceGrantOwnerKey`) of the owner refs whose flag is on. */
export async function readEnabledResourceGrantOwners(
  admin: TypedSupabaseClient,
  refs: readonly ResourceGrantOwnerRef[]
): Promise<Set<string>> {
  const enabled = new Set<string>();
  const flagged = refs.filter((ref) => flagName(ref.resourceType) !== null);
  if (flagged.length === 0) return enabled;

  const wsIds = [...new Set(flagged.map((ref) => ref.wsId))];
  const names = [
    ...new Set(flagged.map((ref) => flagName(ref.resourceType) as string)),
  ];
  try {
    const { data, error } = await admin
      .from('workspace_secrets')
      .select('ws_id,name,value')
      .in('ws_id', wsIds)
      .in('name', names);
    if (error) {
      console.error('Failed to read resource grant owner flags', { error });
      return enabled;
    }
    const values = new Map<string, Array<string | null>>();
    for (const row of data ?? []) {
      const key = resourceGrantOwnerKey(row.ws_id, row.name);
      values.set(key, [...(values.get(key) ?? []), row.value]);
    }
    for (const ref of flagged) {
      const found = values.get(
        resourceGrantOwnerKey(ref.wsId, flagName(ref.resourceType) as string)
      );
      if (found?.length && found.every((value) => value === 'true'))
        enabled.add(resourceGrantOwnerKey(ref.wsId, ref.resourceType));
    }
  } catch (error) {
    console.error('Failed to read resource grant owner flags', { error });
    return new Set();
  }
  return enabled;
}

export async function isResourceGrantOwnerEnabled(
  admin: TypedSupabaseClient,
  wsId: string,
  resourceType: string
) {
  const enabled = await readEnabledResourceGrantOwners(admin, [
    { wsId, resourceType },
  ]);
  return enabled.has(resourceGrantOwnerKey(wsId, resourceType));
}
