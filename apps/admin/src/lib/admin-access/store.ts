import 'server-only';

import {
  type AdminAccessAuditAction,
  type AdminAccessGrantRow,
  adminAccessDb,
} from './grant-records';
import type { AdminAccessRole } from './sections';

export {
  type AdminAccessAuditAction,
  type AdminAccessGrantRow,
  auditPath,
  loadActiveAdminAccessGrants,
  recordAdminAccessEvent,
  toAdminAccessGrant,
} from './grant-records';

export async function listAdminAccessGrants(): Promise<AdminAccessGrantRow[]> {
  const db = await adminAccessDb();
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
  const db = await adminAccessDb();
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
  const db = await adminAccessDb();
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
  const db = await adminAccessDb();
  const { data, error } = await db.rpc('admin_panel_revoke_access', {
    p_actor_id: actorId,
    p_grant_id: grantId,
  });
  if (error) throw error;
  const row = data as AdminAccessGrantRow | null;
  return row?.id ? row : null;
}
