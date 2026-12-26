export type ContactGender = '' | 'MALE' | 'FEMALE' | 'OTHER';
export type ContactListFilter = 'all' | 'people' | 'archived';

export interface ContactSummary {
  id: string;
  fullName: string;
  displayName: string;
  email?: string;
  phone?: string;
  archived: boolean;
  isGuest: boolean;
}

export interface ContactFormDraft {
  id?: string;
  fullName: string;
  displayName: string;
  email: string;
  phone: string;
  address: string;
  gender: ContactGender;
  note: string;
  isGuest: boolean;
  archived: boolean;
}

export type ContactDetailTabKey =
  | 'details'
  | 'groups'
  | 'attendance'
  | 'feedback'
  | 'billing';

export type ContactAttendanceMark = 'present' | 'late' | 'absent' | 'none';

export interface ContactLinkedAccount {
  id: string;
  displayName: string;
  email?: string | null;
  canUnlink?: boolean;
}

export interface ContactGroupMembershipItem {
  id: string;
  groupName: string;
  role: 'student' | 'teacher';
  canRemove?: boolean;
}

export interface ContactAttendanceEntry {
  id: string;
  dateLabel: string;
  groupName: string;
  status: ContactAttendanceMark;
}

export interface ContactAttendanceMonthData {
  monthLabel: string;
  presentCount: number;
  lateCount: number;
  absentCount: number;
  entries: readonly ContactAttendanceEntry[];
}

export interface ContactFeedbackItem {
  id: string;
  groupId: string;
  groupName: string;
  content: string;
  createdAtLabel: string;
  requireAttention: boolean;
  syncPending?: boolean;
}

export interface ContactFeedbackSavePayload {
  groupId: string;
  content: string;
  requireAttention: boolean;
}

export interface ContactInvoiceSummary {
  id: string;
  title: string;
  dateLabel: string;
  totalLabel: string;
  note?: string | null;
  statusLabel?: string | null;
}

export interface ContactBillingSummary {
  outstandingLabel?: string | null;
  invoices: readonly ContactInvoiceSummary[];
  hasMore?: boolean;
  loading?: boolean;
  failed?: boolean;
  denied?: boolean;
}

export interface ContactDetailPermissions {
  canViewPublicInfo: boolean;
  canViewPrivateInfo: boolean;
  canViewGroups: boolean;
  canCheckAttendance: boolean;
  canViewInvoices: boolean;
  canManageContact: boolean;
  canDeleteContact: boolean;
  canManageGroups: boolean;
  canManageFeedback: boolean;
}

export interface ContactDetailRecord {
  id: string;
  displayTitle: string;
  avatarUrl?: string | null;
  fullName?: string | null;
  displayName?: string | null;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  birthdayLabel?: string | null;
  genderLabel?: string | null;
  ethnicity?: string | null;
  guardian?: string | null;
  nationalId?: string | null;
  note?: string | null;
  isGuest?: boolean;
  isArchived?: boolean;
  archivedUntilLabel?: string | null;
  linkedAccounts: readonly ContactLinkedAccount[];
  groups: readonly ContactGroupMembershipItem[];
  attendance?: ContactAttendanceMonthData | null;
  feedbacks: readonly ContactFeedbackItem[];
  billing?: ContactBillingSummary | null;
}
