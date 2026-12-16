import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { AdminAccessGrant, AdminAccessRole } from './sections';

// Grant reads and audit writes shared by route handlers and the proxy. The
// proxy is bundled outside the server-components environment, so this module
// carries no `server-only` marker; `store.ts` adds it for everything else.

export interface AdminAccessGrantRow {
  can_write: boolean;
  created_at: string;
  email: string;
  expires_at: string | null;
  granted_by: string | null;
  id: string;
  note: string | null;
  revoked_at: string | null;
  revoked_by: string | null;
  role: string;
  sections: string[];
  user_id: string | null;
}

export type AdminAccessAuditAction =
  | 'grant'
  | 'revoke'
  | 'page_view'
  | 'page_denied'
  | 'write_denied'
  | 'invite_sent';

const MAX_AUDIT_PATH = 512;

export async function adminAccessDb() {
  return (await createAdminClient({ noCookie: true })).schema('private');
}

export function toAdminAccessGrant(row: AdminAccessGrantRow): AdminAccessGrant {
  return {
    canWrite: row.can_write,
    email: row.email,
    expiresAt: row.expires_at,
    id: row.id,
    revokedAt: row.revoked_at,
    role: row.role as AdminAccessRole,
    sections: row.sections,
  };
}

/** Pathname only: query strings can carry tokens and are never recorded. */
export function auditPath(pathname: string) {
  return (pathname.split('?')[0] ?? '').slice(0, MAX_AUDIT_PATH);
}

export type AdminAccessGrantLookup =
  | { grants: AdminAccessGrant[]; ok: true }
  | { ok: false };

/**
 * Active grants for an account, binding grants made for its confirmed address
 * first. A failed lookup is reported as such, so callers can fail closed.
 */
export async function lookupActiveAdminAccessGrants(
  userId: string
): Promise<AdminAccessGrantLookup> {
  try {
    const db = await adminAccessDb();
    const { data, error } = await db.rpc('admin_panel_active_grants', {
      p_user_id: userId,
    });
    if (error) throw error;
    return {
      grants: ((data ?? []) as AdminAccessGrantRow[]).map(toAdminAccessGrant),
      ok: true,
    };
  } catch (error) {
    console.error('Admin access grants unavailable', error);
    return { ok: false };
  }
}

/** Active grants for an account; none when the lookup fails. */
export async function loadActiveAdminAccessGrants(
  userId: string
): Promise<AdminAccessGrant[]> {
  const lookup = await lookupActiveAdminAccessGrants(userId);
  return lookup.ok ? lookup.grants : [];
}

export async function recordAdminAccessEvent(event: {
  action: AdminAccessAuditAction;
  actorId: string;
  details?: Record<string, string | number | boolean | null>;
  grantId?: string | null;
  path?: string | null;
  section?: string | null;
}) {
  try {
    const db = await adminAccessDb();
    const { error } = await db.from('admin_panel_access_audit').insert({
      action: event.action,
      actor_id: event.actorId,
      details: event.details ?? {},
      grant_id: event.grantId ?? null,
      path: event.path ? auditPath(event.path) : null,
      section: event.section ?? null,
    });
    if (error) throw error;
  } catch (error) {
    console.error('Admin access audit write failed', error);
  }
}
