interface MergeDatabaseError {
  message?: string;
  details?: string | null;
}

/**
 * Kinds of data that made the database refuse a merge, or null when it stopped
 * for another reason. A refused merge has changed nothing.
 */
export function mergeBlockers(error: MergeDatabaseError): string[] | null {
  if (error.message !== 'CONTACT_MERGE_BLOCKED') return null;
  const kinds = (error.details ?? '').split(',').filter(Boolean);
  return kinds.length > 0 ? kinds : ['other'];
}

export function mergeBlockedMessage(kinds: string[]) {
  const names = kinds.map((kind) => kind.replaceAll('_', ' ')).join(', ');
  return `Nothing was changed. This contact still has data that a merge does not move: ${names}`;
}
