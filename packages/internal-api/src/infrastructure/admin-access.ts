import {
  encodePathSegment,
  getInternalApiClient,
  type InternalApiClientOptions,
} from '../client';

// Section-scoped Admin panel access for staff and auditors.

export type AdminAccessSectionId =
  | 'deployments'
  | 'billing'
  | 'audit_logs'
  | 'changelog';

export type AdminAccessRole = 'staff' | 'auditor' | 'custom';

export interface AdminAccessGrantView {
  canWrite: boolean;
  createdAt: string;
  email: string;
  expiresAt: string | null;
  grantedBy: string | null;
  id: string;
  /** Whether the grant is bound to a signed-up account with this address. */
  linked: boolean;
  note: string | null;
  revokedAt: string | null;
  revokedBy: string | null;
  role: AdminAccessRole;
  sections: AdminAccessSectionId[];
}

export interface ListAdminAccessGrantsResponse {
  grants: AdminAccessGrantView[];
}

export interface CreateAdminAccessGrantPayload {
  canWrite: boolean;
  email: string;
  /** ISO time, or null for no expiry. */
  expiresAt: string | null;
  note?: string;
  role: AdminAccessRole;
  sections: AdminAccessSectionId[];
  sendInvite: boolean;
}

export interface CreateAdminAccessGrantResponse {
  grant: AdminAccessGrantView;
  invite: 'sent' | 'blocked' | 'failed' | 'skipped';
}

export type AdminAccessAuditAction =
  | 'grant'
  | 'revoke'
  | 'page_view'
  | 'page_denied'
  | 'write_denied'
  | 'invite_sent';

export interface AdminAccessAuditEvent {
  action: AdminAccessAuditAction;
  actor: string | null;
  details: Partial<
    Record<
      'email' | 'role' | 'sections' | 'can_write' | 'expires_at' | 'outcome',
      string | boolean | null
    >
  >;
  id: number;
  occurredAt: string;
  path: string | null;
  section: string | null;
}

export interface ListAdminAccessAuditResponse {
  events: AdminAccessAuditEvent[];
  nextCursor: number | null;
}

const BASE = '/api/v1/infrastructure/admin-access';

export function listAdminAccessGrants(options?: InternalApiClientOptions) {
  return getInternalApiClient(options).json<ListAdminAccessGrantsResponse>(
    BASE,
    { cache: 'no-store' }
  );
}

export function createAdminAccessGrant(
  payload: CreateAdminAccessGrantPayload,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<CreateAdminAccessGrantResponse>(
    BASE,
    {
      body: JSON.stringify(payload),
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      method: 'POST',
    }
  );
}

export function revokeAdminAccessGrant(
  grantId: string,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<{ id: string; revokedAt: string }>(
    `${BASE}/${encodePathSegment(grantId)}`,
    { cache: 'no-store', method: 'DELETE' }
  );
}

export function listAdminAccessAudit(
  params: { before?: number } = {},
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<ListAdminAccessAuditResponse>(
    `${BASE}/audit`,
    { cache: 'no-store', query: { before: params.before } }
  );
}
