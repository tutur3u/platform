import 'server-only';

import { EmailService } from '@tuturuuu/email-service';
import { ROOT_WORKSPACE_ID } from '@tuturuuu/utils/constants';
import type { AdminAccessSectionId } from './sections';

const ADMIN_URL = 'https://tuturuuu.com/admin';

const SECTION_LABELS: Record<AdminAccessSectionId, string> = {
  audit_logs: 'Access audit log',
  billing: 'Costs and billing',
  changelog: 'Changelog',
  deployments: 'Deployments',
};

function escapeHtml(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function buildAdminAccessInvite(input: {
  canWrite: boolean;
  expiresAt: string | null;
  sections: readonly AdminAccessSectionId[];
}) {
  const sections = input.sections.map((section) => SECTION_LABELS[section]);
  const access = input.canWrite ? 'view and edit' : 'view';
  const expiry = input.expiresAt
    ? `Your access ends on ${new Date(input.expiresAt).toUTCString()}.`
    : '';
  const text = [
    `You can now ${access} these parts of the Tuturuuu Admin panel:`,
    ...sections.map((section) => `- ${section}`),
    '',
    expiry,
    `Sign in with this email address at ${ADMIN_URL}`,
  ]
    .filter((line, index, lines) => line || lines[index - 1])
    .join('\n');
  const html = [
    `<p>You can now ${access} these parts of the Tuturuuu Admin panel:</p>`,
    `<ul>${sections.map((section) => `<li>${escapeHtml(section)}</li>`).join('')}</ul>`,
    expiry ? `<p>${escapeHtml(expiry)}</p>` : '',
    `<p>Sign in with this email address at <a href="${ADMIN_URL}">${ADMIN_URL}</a>.</p>`,
  ].join('');
  return {
    html,
    subject: 'You have access to the Tuturuuu Admin panel',
    text,
  };
}

/** Sends the invite through the root workspace's EmailService. */
export async function sendAdminAccessInvite(input: {
  canWrite: boolean;
  email: string;
  expiresAt: string | null;
  grantId: string;
  sections: readonly AdminAccessSectionId[];
}): Promise<'sent' | 'blocked' | 'failed'> {
  try {
    const content = buildAdminAccessInvite(input);
    const service = await EmailService.fromRootWorkspace();
    const result = await service.sendInternal({
      content,
      metadata: {
        entityId: input.grantId,
        entityType: 'admin_access_grant',
        priority: 'high',
        templateType: 'admin-access-invite',
        wsId: ROOT_WORKSPACE_ID,
      },
      recipients: { to: [input.email] },
    });
    if (result.success) return 'sent';
    return result.blockedRecipients?.length ? 'blocked' : 'failed';
  } catch (error) {
    console.error('Admin access invite failed', error);
    return 'failed';
  }
}
