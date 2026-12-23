import type { WorkspaceUserReport } from '@tuturuuu/types';

export type ReportWithNames = WorkspaceUserReport & {
  group_name: string;
  creator_name?: string | null;
  user_name?: string | null;
};

export type FollowUpClientProps = {
  wsId: string;
  workspaceName?: string;
  userId: string;
  userName?: string;
  userEmail?: string;
  /** The person has an email that this viewer does not see. */
  hasHiddenEmail?: boolean;
  userArchived?: boolean;
  userArchivedUntil?: string | null;
  userNote?: string | null;
  emailCredentials?: { source_name: string; source_email: string };
  userGroups?: Array<{ id: string; name: string | null }>;
  minimumAttendance?: number;
  canCheckUserAttendance?: boolean;
};
