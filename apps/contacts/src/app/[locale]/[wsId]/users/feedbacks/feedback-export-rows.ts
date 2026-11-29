import type { WorkspaceUserFeedbackRecord } from '@tuturuuu/internal-api/users-feedbacks';

/** Feedback export columns, in the order the CSV and XLSX files show them. */
export function toFeedbackExportRows(feedbacks: WorkspaceUserFeedbackRecord[]) {
  return feedbacks.map((feedback) => ({
    ID: feedback.id,
    'Target User': feedback.user_name,
    Group: feedback.group_name,
    Creator: feedback.creator_name,
    'Requires Attention': feedback.require_attention ? 'Yes' : 'No',
    Content: feedback.content,
    'Created At': feedback.created_at,
    'User ID': feedback.user_id,
    'Group ID': feedback.group_id,
    'Creator ID': feedback.creator_id ?? '',
  }));
}
