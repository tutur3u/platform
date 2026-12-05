import { z } from 'zod';
import {
  encodePathSegment,
  getInternalApiClient,
  type InternalApiClientOptions,
} from './client';

/**
 * Workspace resource grants: the owner workspace of a resource shares it with
 * another team workspace at a role, with an expiry for partner workspaces.
 * Portable contract shared by the Web API routes, server data access and the
 * "Share with workspace" dialog. No framework or runtime imports.
 */

export const RESOURCE_GRANT_ROLES = [
  'owner',
  'editor',
  'reviewer',
  'viewer',
] as const;
export type ResourceGrantRole = (typeof RESOURCE_GRANT_ROLES)[number];

/** Resource types registered in the grants table constraint. */
export const RESOURCE_GRANT_TYPES = ['research_project'] as const;
export type ResourceGrantType = (typeof RESOURCE_GRANT_TYPES)[number];

/**
 * Workspace secret (set to `true`) that turns sharing of a resource type on.
 * The owner workspace and the grantee workspace both need it.
 */
export const RESOURCE_GRANT_TYPE_FLAGS: Record<ResourceGrantType, string> = {
  research_project: 'research_app',
};

/** The internal staff workspace: the only grantee allowed open-ended grants. */
export const RESOURCE_GRANT_INTERNAL_WORKSPACE_ID =
  '00000000-0000-0000-0000-000000000000';

/** Longest grant the database accepts, measured from the write. */
export const RESOURCE_GRANT_MAX_DAYS = 366;

const ROLE_RANK: Record<ResourceGrantRole, number> = {
  owner: 4,
  editor: 3,
  reviewer: 2,
  viewer: 1,
};

export function resourceGrantRoleRank(role: string): number {
  return ROLE_RANK[role as ResourceGrantRole] ?? 0;
}

/** True when `role` is at least `minRole`; unknown roles never pass. */
export function resourceGrantRoleSatisfies(role: string, minRole: string) {
  const required = resourceGrantRoleRank(minRole);
  return required > 0 && resourceGrantRoleRank(role) >= required;
}

export function isPartnerGrantee(granteeWsId: string) {
  return granteeWsId !== RESOURCE_GRANT_INTERNAL_WORKSPACE_ID;
}

export type ResourceGrantStatus = 'active' | 'expired' | 'revoked';

export interface ResourceGrantWorkspace {
  id: string;
  name: string | null;
  avatarUrl: string | null;
}

export interface ResourceGrant {
  id: string;
  resourceType: ResourceGrantType;
  resourceId: string;
  ownerWsId: string;
  granteeWsId: string;
  grantee: ResourceGrantWorkspace | null;
  /** Present on route responses; the received list shows who shared. */
  owner?: ResourceGrantWorkspace | null;
  role: ResourceGrantRole;
  expiresAt: string | null;
  createdAt: string;
  createdBy: string | null;
  updatedAt: string | null;
  revokedAt: string | null;
  status: ResourceGrantStatus;
}

export function resourceGrantStatus(
  grant: { expiresAt: string | null; revokedAt: string | null },
  now: Date = new Date()
): ResourceGrantStatus {
  if (grant.revokedAt) return 'revoked';
  if (grant.expiresAt && Date.parse(grant.expiresAt) <= now.getTime())
    return 'expired';
  return 'active';
}

/** Managers are warned this many days before an active grant ends. */
export const RESOURCE_GRANT_EXPIRY_WARNING_DAYS = 14;

/** True when an active grant ends within the warning window. */
export function isResourceGrantExpiringSoon(
  grant: { expiresAt: string | null; revokedAt: string | null },
  now: Date = new Date()
) {
  if (!grant.expiresAt || resourceGrantStatus(grant, now) !== 'active')
    return false;
  return (
    Date.parse(grant.expiresAt) - now.getTime() <=
    RESOURCE_GRANT_EXPIRY_WARNING_DAYS * 86_400_000
  );
}

export type ResourceGrantExpiryIssue =
  | 'expiry_required'
  | 'expiry_in_past'
  | 'expiry_too_far';

/**
 * Mirrors the database expiry rules so the dialog and the routes can answer
 * before a write: partner grants need an expiry within RESOURCE_GRANT_MAX_DAYS.
 */
export function resourceGrantExpiryIssue(
  granteeWsId: string,
  expiresAt: string | null,
  now: Date = new Date()
): ResourceGrantExpiryIssue | null {
  if (!expiresAt)
    return isPartnerGrantee(granteeWsId) ? 'expiry_required' : null;
  const at = Date.parse(expiresAt);
  if (!Number.isFinite(at) || at <= now.getTime()) return 'expiry_in_past';
  if (at > now.getTime() + RESOURCE_GRANT_MAX_DAYS * 86_400_000)
    return 'expiry_too_far';
  return null;
}

/** Same shape the database constraint enforces. */
export const resourceGrantResourceIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u);

export const resourceGrantTypeSchema = z.enum(RESOURCE_GRANT_TYPES);
export const resourceGrantRoleSchema = z.enum(RESOURCE_GRANT_ROLES);

export const resourceGrantResourceQuerySchema = z.object({
  resourceType: resourceGrantTypeSchema,
  resourceId: resourceGrantResourceIdSchema,
});

export const createResourceGrantInputSchema = z
  .object({
    resourceType: resourceGrantTypeSchema,
    resourceId: resourceGrantResourceIdSchema,
    granteeWsId: z.guid(),
    role: resourceGrantRoleSchema,
    expiresAt: z.iso.datetime({ offset: true }).nullable(),
  })
  .strict();
export type CreateResourceGrantInput = z.infer<
  typeof createResourceGrantInputSchema
>;

export const updateResourceGrantInputSchema = z
  .object({
    role: resourceGrantRoleSchema.optional(),
    expiresAt: z.iso.datetime({ offset: true }).nullable().optional(),
  })
  .strict()
  .refine(
    (value) => value.role !== undefined || value.expiresAt !== undefined,
    { message: 'Nothing to update' }
  );
export type UpdateResourceGrantInput = z.infer<
  typeof updateResourceGrantInputSchema
>;

/** Stable error codes the routes return and the dialog localizes. */
export const RESOURCE_GRANT_ERROR_CODES = [
  'RESOURCE_GRANTS_UNAVAILABLE',
  'RESOURCE_GRANT_INVALID',
  'RESOURCE_GRANT_EXPIRY_REQUIRED',
  'RESOURCE_GRANT_EXPIRY_IN_PAST',
  'RESOURCE_GRANT_EXPIRY_TOO_FAR',
  'RESOURCE_GRANT_SELF_GRANT',
  'RESOURCE_GRANT_GRANTEE_UNAVAILABLE',
  'RESOURCE_GRANT_CONFLICT',
  'RESOURCE_GRANT_NOT_FOUND',
  'RESOURCE_GRANT_REVOKED',
  'RESOURCE_GRANT_FORBIDDEN',
] as const;
export type ResourceGrantErrorCode =
  (typeof RESOURCE_GRANT_ERROR_CODES)[number];

export function expiryIssueErrorCode(
  issue: ResourceGrantExpiryIssue
): ResourceGrantErrorCode {
  if (issue === 'expiry_required') return 'RESOURCE_GRANT_EXPIRY_REQUIRED';
  if (issue === 'expiry_in_past') return 'RESOURCE_GRANT_EXPIRY_IN_PAST';
  return 'RESOURCE_GRANT_EXPIRY_TOO_FAR';
}

export interface ResourceGrantsResponse {
  /** False until the grants migration is applied; sharing is then off. */
  available: boolean;
  /** Whether the caller may create, change and revoke grants here. */
  canManage: boolean;
  data: ResourceGrant[];
}

export interface ResourceGrantResponse {
  data: ResourceGrant;
}

export interface ResourceGrantShareTargetsResponse {
  data: ResourceGrantWorkspace[];
}

export interface ResourceGrantShareTargetResponse {
  data: ResourceGrantWorkspace;
}

// Client -----------------------------------------------------------------------

function grantsPath(workspaceId: string) {
  return `/api/v1/workspaces/${encodePathSegment(workspaceId)}/resource-grants`;
}

export interface ResourceRef {
  resourceType: ResourceGrantType;
  resourceId: string;
}

export async function listResourceGrants(
  workspaceId: string,
  resource: ResourceRef,
  options?: InternalApiClientOptions
) {
  const query = new URLSearchParams({
    resourceType: resource.resourceType,
    resourceId: resource.resourceId,
  });
  return getInternalApiClient(options).json<ResourceGrantsResponse>(
    `${grantsPath(workspaceId)}?${query.toString()}`,
    { cache: 'no-store' }
  );
}

export async function listReceivedResourceGrants(
  workspaceId: string,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<ResourceGrantsResponse>(
    `${grantsPath(workspaceId)}/received`,
    { cache: 'no-store' }
  );
}

export async function listResourceGrantShareTargets(
  workspaceId: string,
  resourceType: ResourceGrantType,
  options?: InternalApiClientOptions
) {
  const query = new URLSearchParams({ resourceType });
  return getInternalApiClient(options).json<ResourceGrantShareTargetsResponse>(
    `${grantsPath(workspaceId)}/share-targets?${query.toString()}`,
    { cache: 'no-store' }
  );
}

/**
 * Display name of a pasted workspace id, so the sharer can confirm the
 * partner before granting. Unknown, personal and other unavailable ids all
 * answer the same `RESOURCE_GRANT_GRANTEE_UNAVAILABLE` error.
 */
export async function resolveResourceGrantShareTarget(
  workspaceId: string,
  resourceType: ResourceGrantType,
  granteeWsId: string,
  options?: InternalApiClientOptions
) {
  const query = new URLSearchParams({ resourceType });
  return getInternalApiClient(options).json<ResourceGrantShareTargetResponse>(
    `${grantsPath(workspaceId)}/share-targets/${encodePathSegment(granteeWsId)}?${query.toString()}`,
    { cache: 'no-store' }
  );
}

export async function createResourceGrant(
  workspaceId: string,
  input: CreateResourceGrantInput,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<ResourceGrantResponse>(
    grantsPath(workspaceId),
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    }
  );
}

export async function updateResourceGrant(
  workspaceId: string,
  grantId: string,
  input: UpdateResourceGrantInput,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<ResourceGrantResponse>(
    `${grantsPath(workspaceId)}/${encodePathSegment(grantId)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    }
  );
}

export async function revokeResourceGrant(
  workspaceId: string,
  grantId: string,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<ResourceGrantResponse>(
    `${grantsPath(workspaceId)}/${encodePathSegment(grantId)}`,
    { method: 'DELETE' }
  );
}
