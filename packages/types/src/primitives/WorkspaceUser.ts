export interface WorkspaceUser {
  id: string;
  name?: string;
  full_name?: string | null;
  display_name?: string | null;
  avatar_url?: string | null;
  bio?: string | null;
  handle?: string | null;
  email?: string | null;
  new_email?: string | null;
  phone?: string | null;
  birthday?: string | null;
  gender?: string | null;
  attendance_count?: number;
  ethnicity?: string | null;
  guardian?: string | null;
  national_id?: string | null;
  address?: string | null;
  warehouse_id?: string | null;
  note?: string | null;
  archival_note?: string | null;
  ws_id?: string | null;
  default_workspace_id?: string | null;
  archived?: boolean | null;
  archived_until?: string | null;
  balance?: number | null;
  linked_users?: {
    id: string;
    display_name: string | null;
  }[];
  has_require_attention_feedback?: boolean | null;
  href?: string;
  attendance?: WorkspaceUserAttendance[];
  created_at?: string | null;
  deleted?: boolean | null;
}

export interface WorkspaceUserAttendance {
  date: string;
  /** The lesson the mark belongs to; null for a mark on the day itself. */
  session_id?: string | null;
  /** The day's lesson marks replace this mark, so calendars leave it out. */
  superseded?: boolean;
  status: string;
  groups?: {
    id: string;
    name: string;
  }[];
}
