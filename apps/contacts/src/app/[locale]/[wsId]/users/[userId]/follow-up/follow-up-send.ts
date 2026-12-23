import * as z from 'zod';

export const FollowUpSchema = z.object({
  source_name: z.string().min(1),
  source_email: z.email(),
  subject: z.string().min(1),
  content: z.string().min(1),
  to_email: z.email().optional(),
});

export type FollowUpEmail = {
  content: string;
  groupId?: string;
  managerName?: string;
  subject: string;
  to: string;
};

/** The manager as the email names them: without a name, the workspace. */
export function followUpManagerName(
  manager: { full_name: string | null },
  workspaceName: string | undefined
) {
  return manager.full_name || workspaceName;
}

/** Without a recipient, the server uses the current email of the person. */
export function followUpRequest(email: FollowUpEmail, reportHtml: string) {
  return {
    subject: email.subject,
    content: reportHtml,
    to_email: email.to || undefined,
  };
}

/** The day on this device as dd/mm/yyyy, whatever its regional format is. */
export function formatFollowUpDate(date: Date) {
  const day = date.getDate().toString().padStart(2, '0');
  const month = (date.getMonth() + 1).toString().padStart(2, '0');
  return `${day}/${month}/${date.getFullYear()}`;
}

function isSameEmail(a: FollowUpEmail, b: FollowUpEmail) {
  return (
    a.to === b.to &&
    a.subject === b.subject &&
    a.content === b.content &&
    a.groupId === b.groupId &&
    a.managerName === b.managerName
  );
}

/**
 * Send needs a manager and a sender, and an email that was not just sent. The
 * manager may have no name, see `followUpManagerName`.
 */
export function canSendFollowUp({
  email,
  hasManager,
  isSending,
  lastSent,
  sender,
}: {
  email: FollowUpEmail;
  hasManager: boolean;
  isSending: boolean;
  lastSent: FollowUpEmail | null;
  sender?: { source_email: string; source_name: string };
}) {
  if (isSending || !hasManager) return false;
  if (!sender?.source_name || !sender.source_email) return false;
  return !lastSent || !isSameEmail(email, lastSent);
}
