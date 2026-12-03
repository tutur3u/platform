import 'server-only';
import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';

/** Where a document came from. `null` is an ordinary doc. */
export type DocumentSource = 'meeting' | null;

/**
 * Which of these documents back a Meet meeting. Callers pass only documents
 * the viewer can already read, and the answer carries no meeting id, tab or
 * participant, so it adds one bit per visible row. Returns null on a read
 * error so the caller fails the request instead of mislabelling rows.
 */
export async function loadMeetingDocumentIds(
  sbAdmin: TypedSupabaseClient,
  documentIds: readonly string[]
): Promise<Set<string> | null> {
  if (documentIds.length === 0) return new Set();
  const { data, error } = await sbAdmin
    .schema('private')
    .from('meeting_documents')
    .select('document_id')
    .in('document_id', [...documentIds]);
  if (error) {
    console.error('Error loading document sources:', error.message);
    return null;
  }
  return new Set((data ?? []).map((row) => row.document_id));
}

export function attachDocumentSource<T extends { id: string }>(
  row: T,
  meetingIds: ReadonlySet<string>
): T & { source: DocumentSource } {
  return { ...row, source: meetingIds.has(row.id) ? 'meeting' : null };
}
