import 'server-only';

import { createAdminClient } from '@tuturuuu/supabase/next/server';
import type { AdminAccessGrant, AdminAccessRole } from './sections';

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

async function privateDb() {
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

/**
 * Active grants for an account, binding grants made for its confirmed address
 * first. With `viewPath`, the page view is recorded in the same round trip.
 * Any failure returns no grants, so the gate falls back to root-only access.
 */
export async function loadActiveAdminAccessGrants(
  userId: string,
  viewPath?: string
): Promise<AdminAccessGrant[]> {
  try {
    const db = await privateDb();
    const { data, error } = await db.rpc('admin_panel_active_grants', {
      p_user_id: userId,
      ...(viewPath ? { p_view_path: auditPath(viewPath) } : {}),
    });
    if (error) throw error;
    return ((data ?? []) as AdminAccessGrantRow[]).map(toAdminAccessGrant);
  } catch (error) {
    console.error('Admin access grants unavailable', error);
    return [];
  }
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
    const db = await privateDb();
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

export async function listAdminAccessGrants(): Promise<AdminAccessGrantRow[]> {
  const db = await privateDb();
  const { data, error } = await db
    .from('admin_panel_access_grants')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(200);
  if (error) throw error;
  return (data ?? []) as AdminAccessGrantRow[];
}

export interface AdminAccessAuditRow {
  action: AdminAccessAuditAction;
  actor_id: string | null;
  details: Record<string, unknown>;
  grant_id: string | null;
  id: number;
  occurred_at: string;
  path: string | null;
  section: string | null;
}

export async function listAdminAccessAudit({
  before,
  limit,
}: {
  before?: number;
  limit: number;
}): Promise<AdminAccessAuditRow[]> {
  const db = await privateDb();
  let query = db
    .from('admin_panel_access_audit')
    .select(
      'id, occurred_at, actor_id, action, grant_id, section, path, details'
    )
    .order('id', { ascending: false })
    .limit(limit);
  if (before) query = query.lt('id', before);
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as AdminAccessAuditRow[];
}

export async function grantAdminAccess(input: {
  actorId: string;
  canWrite: boolean;
  email: string;
  expiresAt: string | null;
  note: string | null;
  role: AdminAccessRole;
  sections: string[];
}) {
  const db = await privateDb();
  const { data, error } = await db.rpc('admin_panel_grant_access', {
    p_actor_id: input.actorId,
    p_can_write: input.canWrite,
    p_email: input.email,
    p_expires_at: input.expiresAt as string,
    p_note: input.note as string,
    p_role: input.role,
    p_sections: input.sections,
  });
  return { data: data as AdminAccessGrantRow | null, error };
}

export async function revokeAdminAccess(actorId: string, grantId: string) {
  const db = await privateDb();
  const { data, error } = await db.rpc('admin_panel_revoke_access', {
    p_actor_id: actorId,
    p_grant_id: grantId,
  });
  if (error) throw error;
  const row = data as AdminAccessGrantRow | null;
  return row?.id ? row : null;
}
