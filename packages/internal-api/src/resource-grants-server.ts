import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import {
  type ResourceGrant,
  type ResourceGrantRole,
  type ResourceGrantType,
  type ResourceGrantWorkspace,
  resourceGrantStatus,
} from './resource-grants';
import {
  isResourceGrantOwnerEnabled,
  readEnabledResourceGrantOwners,
  resourceGrantOwnerKey,
} from './resource-grants-flags';

export {
  isResourceGrantOwnerEnabled,
  readEnabledResourceGrantOwners,
  resourceGrantOwnerKey,
} from './resource-grants-flags';

/**
 * Server data access for workspace resource grants. Callers inject a
 * service-role client after they authorize the actor; the database triggers
 * re-check that actor on every write, so a missing route check still cannot
 * create or change a grant. Every read tolerates the pre-migration schema
 * (`available: false`) instead of failing the request. Received grants and
 * the checks count a grant only while its owner workspace has the resource
 * type's flag on.
 */

const GRANTS = 'workspace_resource_grants';
const COLUMNS =
  'id,resource_type,resource_id,owner_ws_id,grantee_ws_id,role,expires_at,created_by,created_at,updated_at,revoked_at';

export interface ResourceGrantRow {
  id: string;
  resource_type: string;
  resource_id: string;
  owner_ws_id: string;
  grantee_ws_id: string;
  role: string;
  expires_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string | null;
  revoked_at: string | null;
}

function errorCode(error: unknown) {
  return error && typeof error === 'object' && 'code' in error
    ? String((error as { code: unknown }).code)
    : '';
}

/** Missing table, schema exposure or function: the migration is not applied. */
export function isMissingResourceGrantSchema(error: unknown) {
  return [
    '42P01',
    '42883',
    '3F000',
    'PGRST106',
    'PGRST202',
    'PGRST205',
  ].includes(errorCode(error));
}

export type ResourceGrantWriteFailure =
  | 'unavailable'
  | 'conflict'
  | 'forbidden'
  | 'invalid'
  | 'not_found'
  | 'revoked'
  | 'error';

export function classifyResourceGrantWriteError(
  error: unknown
): ResourceGrantWriteFailure {
  if (isMissingResourceGrantSchema(error)) return 'unavailable';
  const code = errorCode(error);
  if (code === '23505') return 'conflict';
  if (code === '42501') return 'forbidden';
  if (code === '23514' || code === '22023' || code === '22P02')
    return 'invalid';
  if (code === 'PGRST116') return 'not_found';
  return 'error';
}

export type ResourceGrantRead<T> =
  | { available: true; data: T; error: null }
  | { available: false; data: T; error: null }
  | { available: true; data: T; error: unknown };

export type ResourceGrantWrite =
  | { ok: true; row: ResourceGrantRow }
  | { ok: false; reason: ResourceGrantWriteFailure; error?: unknown };

function grantsTable(admin: TypedSupabaseClient) {
  return admin.schema('private').from(GRANTS);
}

async function settle<T>(
  read: () => PromiseLike<{ data: T | null; error: unknown }>,
  empty: T
): Promise<ResourceGrantRead<T>> {
  try {
    const { data, error } = await read();
    if (error) {
      if (isMissingResourceGrantSchema(error))
        return { available: false, data: empty, error: null };
      return { available: true, data: empty, error };
    }
    return { available: true, data: data ?? empty, error: null };
  } catch (error) {
    if (isMissingResourceGrantSchema(error))
      return { available: false, data: empty, error: null };
    return { available: true, data: empty, error };
  }
}

async function settleWrite(
  write: () => PromiseLike<{ data: ResourceGrantRow | null; error: unknown }>
): Promise<ResourceGrantWrite> {
  try {
    const { data, error } = await write();
    if (error)
      return {
        ok: false,
        reason: classifyResourceGrantWriteError(error),
        error,
      };
    if (!data) return { ok: false, reason: 'not_found' };
    return { ok: true, row: data };
  } catch (error) {
    return { ok: false, reason: classifyResourceGrantWriteError(error), error };
  }
}

/** Live and expired (not revoked) grants of one resource of the owner. */
export function readOwnedResourceGrants(
  admin: TypedSupabaseClient,
  ref: {
    ownerWsId: string;
    resourceType: ResourceGrantType;
    resourceId: string;
  }
) {
  return settle<ResourceGrantRow[]>(
    () =>
      grantsTable(admin)
        .select(COLUMNS)
        .eq('owner_ws_id', ref.ownerWsId)
        .eq('resource_type', ref.resourceType)
        .eq('resource_id', ref.resourceId)
        .is('revoked_at', null)
        .order('created_at', { ascending: true })
        .limit(200),
    []
  );
}

/**
 * Grants made to a workspace, limited to the resource types it may use and to
 * owners whose flag for that type is on.
 */
export async function readReceivedResourceGrants(
  admin: TypedSupabaseClient,
  ref: { granteeWsId: string; resourceTypes: readonly ResourceGrantType[] }
) {
  if (ref.resourceTypes.length === 0)
    return { available: true, data: [], error: null } as const;
  const read = await settle<ResourceGrantRow[]>(
    () =>
      grantsTable(admin)
        .select(COLUMNS)
        .eq('grantee_ws_id', ref.granteeWsId)
        .in('resource_type', ref.resourceTypes)
        .is('revoked_at', null)
        .order('created_at', { ascending: true })
        .limit(200),
    []
  );
  if (read.data.length === 0) return read;
  const enabled = await readEnabledResourceGrantOwners(
    admin,
    read.data.map((row) => ({
      wsId: row.owner_ws_id,
      resourceType: row.resource_type,
    }))
  );
  return {
    ...read,
    data: read.data.filter((row) =>
      enabled.has(resourceGrantOwnerKey(row.owner_ws_id, row.resource_type))
    ),
  };
}

/** One grant, only when it belongs to the owner workspace (IDOR fence). */
export function readOwnedResourceGrant(
  admin: TypedSupabaseClient,
  ref: { ownerWsId: string; grantId: string }
) {
  return settle<ResourceGrantRow | null>(
    () =>
      grantsTable(admin)
        .select(COLUMNS)
        .eq('id', ref.grantId)
        .eq('owner_ws_id', ref.ownerWsId)
        .maybeSingle(),
    null
  );
}

export function insertResourceGrant(
  admin: TypedSupabaseClient,
  input: {
    actorId: string;
    ownerWsId: string;
    resourceType: ResourceGrantType;
    resourceId: string;
    granteeWsId: string;
    role: ResourceGrantRole;
    expiresAt: string | null;
  }
) {
  return settleWrite(() =>
    grantsTable(admin)
      .insert({
        resource_type: input.resourceType,
        resource_id: input.resourceId,
        owner_ws_id: input.ownerWsId,
        grantee_ws_id: input.granteeWsId,
        role: input.role,
        expires_at: input.expiresAt,
        created_by: input.actorId,
      })
      .select(COLUMNS)
      .single()
  );
}

/** Role or expiry change of a live grant of the owner workspace. */
export function updateResourceGrantRow(
  admin: TypedSupabaseClient,
  input: {
    actorId: string;
    ownerWsId: string;
    grantId: string;
    role?: ResourceGrantRole;
    expiresAt?: string | null;
  }
) {
  // Only the columns the service role may update; the trigger stamps the rest.
  const values: {
    updated_by: string;
    role?: ResourceGrantRole;
    expires_at?: string | null;
  } = { updated_by: input.actorId };
  if (input.role !== undefined) values.role = input.role;
  if (input.expiresAt !== undefined) values.expires_at = input.expiresAt;
  return settleWrite(() =>
    grantsTable(admin)
      .update(values)
      .eq('id', input.grantId)
      .eq('owner_ws_id', input.ownerWsId)
      .is('revoked_at', null)
      .select(COLUMNS)
      .maybeSingle()
  );
}

/** Terminal revocation; the database stamps the clock and the actor. */
export function revokeResourceGrantRow(
  admin: TypedSupabaseClient,
  input: { actorId: string; ownerWsId: string; grantId: string }
) {
  return settleWrite(() =>
    grantsTable(admin)
      .update({
        updated_by: input.actorId,
        revoked_at: new Date().toISOString(),
      })
      .eq('id', input.grantId)
      .eq('owner_ws_id', input.ownerWsId)
      .is('revoked_at', null)
      .select(COLUMNS)
      .maybeSingle()
  );
}

/**
 * Whether the grantee workspace holds a live grant of at least `minRole`.
 * `ownerWsId` must come from the consumer's own record of the resource, never
 * from the request. False when the migration is not applied.
 */
export async function hasResourceGrant(
  admin: TypedSupabaseClient,
  ref: {
    resourceType: ResourceGrantType;
    ownerWsId: string;
    resourceId: string;
    granteeWsId: string;
    minRole: ResourceGrantRole;
  }
) {
  const read = await settle<unknown>(
    () =>
      admin.schema('private').rpc('has_resource_grant', {
        p_resource_type: ref.resourceType,
        p_owner_ws_id: ref.ownerWsId,
        p_resource_id: ref.resourceId,
        p_grantee_ws_id: ref.granteeWsId,
        p_min_role: ref.minRole,
      }),
    false
  );
  if (read.data !== true) return { ...read, data: false };
  const ownerEnabled = await isResourceGrantOwnerEnabled(
    admin,
    ref.ownerWsId,
    ref.resourceType
  );
  return { ...read, data: ownerEnabled };
}

/** Highest live role a user reaches through their team workspaces, or null. */
export async function readUserResourceGrantRole(
  admin: TypedSupabaseClient,
  ref: {
    resourceType: ResourceGrantType;
    ownerWsId: string;
    resourceId: string;
    userId: string;
  }
) {
  const read = await settle<unknown>(
    () =>
      admin.schema('private').rpc('user_resource_grant_role', {
        p_resource_type: ref.resourceType,
        p_owner_ws_id: ref.ownerWsId,
        p_resource_id: ref.resourceId,
        p_user_id: ref.userId,
      }),
    null
  );
  const role = typeof read.data === 'string' ? read.data : null;
  if (
    role === null ||
    !(await isResourceGrantOwnerEnabled(admin, ref.ownerWsId, ref.resourceType))
  )
    return { ...read, data: null as ResourceGrantRole | null };
  return { ...read, data: role as ResourceGrantRole | null };
}

export function toResourceGrant(
  row: ResourceGrantRow,
  workspaces: ReadonlyMap<string, ResourceGrantWorkspace>,
  now: Date = new Date()
): ResourceGrant {
  return {
    id: row.id,
    resourceType: row.resource_type as ResourceGrantType,
    resourceId: row.resource_id,
    ownerWsId: row.owner_ws_id,
    granteeWsId: row.grantee_ws_id,
    grantee: workspaces.get(row.grantee_ws_id) ?? null,
    role: row.role as ResourceGrantRole,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    createdBy: row.created_by,
    updatedAt: row.updated_at,
    revokedAt: row.revoked_at,
    status: resourceGrantStatus(
      { expiresAt: row.expires_at, revokedAt: row.revoked_at },
      now
    ),
  };
}
