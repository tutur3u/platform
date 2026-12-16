import 'server-only';

import type {
  AdminAccessAuditEvent,
  AdminAccessGrantView,
  ListAdminAccessAuditResponse,
  ListAdminAccessGrantsResponse,
} from '@tuturuuu/internal-api/infrastructure';
import { lookupAccountEmails } from './manager';
import {
  type AdminAccessGrantRow,
  listAdminAccessAudit,
  listAdminAccessGrants,
} from './store';

const AUDIT_PAGE_SIZE = 50;

// Event details are an allowlist: grants record the address, role, sections,
// write access and expiry; invites record their outcome. Nothing else leaves.
const DETAIL_KEYS = [
  'email',
  'role',
  'sections',
  'can_write',
  'expires_at',
  'outcome',
] as const;

export function toAdminAccessGrantView(
  row: AdminAccessGrantRow,
  emails: Map<string, string>
): AdminAccessGrantView {
  return {
    canWrite: row.can_write,
    createdAt: row.created_at,
    email: row.email,
    expiresAt: row.expires_at,
    grantedBy: row.granted_by ? (emails.get(row.granted_by) ?? null) : null,
    id: row.id,
    linked: row.user_id !== null,
    note: row.note,
    revokedAt: row.revoked_at,
    revokedBy: row.revoked_by ? (emails.get(row.revoked_by) ?? null) : null,
    role: row.role as AdminAccessGrantView['role'],
    sections: row.sections as AdminAccessGrantView['sections'],
  };
}

export async function loadAdminAccessGrantViews(): Promise<ListAdminAccessGrantsResponse> {
  const rows = await listAdminAccessGrants();
  const emails = await lookupAccountEmails(
    rows.flatMap((row) => [row.granted_by, row.revoked_by])
  );
  return { grants: rows.map((row) => toAdminAccessGrantView(row, emails)) };
}

export function pickAdminAccessAuditDetails(details: Record<string, unknown>) {
  const picked: AdminAccessAuditEvent['details'] = {};
  for (const key of DETAIL_KEYS) {
    const value = details[key];
    if (
      typeof value === 'string' ||
      typeof value === 'boolean' ||
      value === null
    ) {
      picked[key] = value;
    } else if (
      Array.isArray(value) &&
      value.every((item) => typeof item === 'string')
    ) {
      picked[key] = value.join(', ');
    }
  }
  return picked;
}

export async function loadAdminAccessAuditPage(
  before?: number
): Promise<ListAdminAccessAuditResponse> {
  const rows = await listAdminAccessAudit({
    before,
    limit: AUDIT_PAGE_SIZE + 1,
  });
  const page = rows.slice(0, AUDIT_PAGE_SIZE);
  const emails = await lookupAccountEmails(page.map((row) => row.actor_id));
  return {
    events: page.map((row) => ({
      action: row.action,
      actor: row.actor_id ? (emails.get(row.actor_id) ?? null) : null,
      details: pickAdminAccessAuditDetails(row.details ?? {}),
      id: row.id,
      occurredAt: row.occurred_at,
      path: row.path,
      section: row.section,
    })),
    nextCursor:
      rows.length > AUDIT_PAGE_SIZE
        ? (page[page.length - 1]?.id ?? null)
        : null,
  };
}
