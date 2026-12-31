/** Both contacts have a mark in the same gradebook column. */
const DOUBLE_MARKS = 'double_marks';
/** The contacts are linked to different platform accounts. */
const DIFFERENT_ACCOUNTS = 'different_accounts';

interface MergeDatabaseError {
  message?: string;
  details?: string | null;
}

/**
 * Kinds of data that made the database refuse a merge, or null when it stopped
 * for another reason. The refused step has changed nothing, but earlier steps of
 * a merge in steps are not undone.
 */
export function mergeBlockers(error: MergeDatabaseError): string[] | null {
  if (error.message !== 'CONTACT_MERGE_BLOCKED') return null;
  const kinds = (error.details ?? '').split(',').filter(Boolean);
  return kinds.length > 0 ? kinds : ['other'];
}

/** With `partial`, earlier steps of the same merge have already moved data. */
export function mergeBlockedMessage(kinds: string[], partial = false) {
  const reason = blockedReason(kinds);
  return partial
    ? `The merge stopped partway, and some data may already have moved to the contact you keep. ${reason}`
    : reason;
}

function blockedReason(kinds: string[]) {
  // Staff can solve these two, so they say how.
  if (kinds.includes(DIFFERENT_ACCOUNTS)) {
    return 'These contacts are linked to different platform accounts and were not merged. Please unlink one of them first.';
  }
  if (kinds.includes(DOUBLE_MARKS)) {
    return 'The contacts were not merged. Both have a mark or feedback in the same gradebook column. Clear one of the two, then merge again.';
  }
  const names = kinds.map((kind) => kind.replaceAll('_', ' ')).join(', ');
  return `The contacts were not merged. One still has data that a merge does not move: ${names}`;
}
