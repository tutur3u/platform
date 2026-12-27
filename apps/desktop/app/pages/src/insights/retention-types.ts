export const RETENTION_CATEGORIES = ['logs', 'usage', 'analytics', 'audit', 'versions', 'snapshots', 'chat', 'media'] as const;
export type RetentionCategory = (typeof RETENTION_CATEGORIES)[number];
export const RETENTION_CHOICES = [7, 30, 90, 365, 'forever'] as const;
export type RetentionChoice = (typeof RETENTION_CHOICES)[number];

export interface RetentionRow {
  category: RetentionCategory;
  keep: RetentionChoice;
  master: boolean;
  bytes: number;
  total: number;
  monthlyBytes: number;
  eligible: number;
}

export interface RetentionPreview {
  token: string;
  cutoff: number | null;
  category: RetentionCategory;
  keep: RetentionChoice;
  remove: number;
  bytes: number;
  /** The names of those chats among them that somebody pinned, renamed or archived. */
  marked?: string[];
  /** Changes saved from chats that could not be taken back after it. */
  undo?: number;
}
