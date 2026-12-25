import type { PostApprovalQueryResult } from './db';

/**
 * Post approval item with joined group data
 * Used in approvals view for user group posts
 */
export type PostApprovalItem = PostApprovalQueryResult & {
  /** The post's homework with this student's results; null until checked. */
  homework?: {
    id: string;
    title: string;
    description: string | null;
    max_score: number | null;
    completed: boolean | null;
    score: number | null;
  }[];
  /** Sent back with a decision, so it applies to the content shown here. */
  reviewed?: string;
  modifier_name?: string | null;
  can_remove_approval?: boolean;
  queue_counts?: {
    queued: number;
    processing: number;
    sent: number;
    failed: number;
    blocked: number;
    cancelled: number;
  };
};
