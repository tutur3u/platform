import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import { decryptField, encryptField } from '@tuturuuu/utils/encryption';
import {
  clampWorkspaceCalendarPlaintextForEncryptedStorage,
  sanitizeWorkspaceCalendarEventFields,
} from '@/lib/calendar/sync-field-limits';

export type LinkedCalendarTitleDeps = {
  admin: TypedSupabaseClient;
  getWorkspaceKey: (wsId: string) => Promise<Buffer | null>;
};

const MEETING_EVENT = {
  provider: 'tuturuuu',
  sync_status: 'local_only',
  type: 'tuturuuu_meeting',
} as const;

/** The title a meeting name is stored as, within the column's limits. */
function storedTitle(name: string, encrypted: boolean) {
  const fit = encrypted
    ? clampWorkspaceCalendarPlaintextForEncryptedStorage({ title: name })
    : sanitizeWorkspaceCalendarEventFields({ title: name });
  return fit.title ?? '';
}

/**
 * Retitles the Calendar events a meeting created (its Tuturuuu-only,
 * Meet-linked events) from the meeting's previous name to its new one.
 *
 * Only an event whose title still matches the previous name follows the
 * rename, so a title someone set in Calendar is kept. Each event keeps its
 * storage mode: an encrypted title is re-encrypted with the workspace key,
 * and an encrypted event is left alone when the key is unavailable or its
 * title does not decrypt, so a title is never stored in plaintext.
 * Provider-synced events are untouched; their titles change through
 * Calendar's own sync. A title changed concurrently is not overwritten.
 */
export async function syncLinkedCalendarTitle(
  { admin, getWorkspaceKey }: LinkedCalendarTitleDeps,
  {
    wsId,
    meetingId,
    previousName,
    name,
  }: { wsId: string; meetingId: string; previousName: string; name: string }
): Promise<{ updated: number; skipped: number }> {
  const { data: events, error } = await admin
    .from('workspace_calendar_events')
    .select('id, title, is_encrypted')
    .eq('ws_id', wsId)
    .eq('provider', MEETING_EVENT.provider)
    .eq('sync_status', MEETING_EVENT.sync_status)
    .eq('scheduling_metadata->>type', MEETING_EVENT.type)
    .eq('scheduling_metadata->>meeting_id', meetingId);
  if (error) throw new Error('linked_calendar_lookup_failed');

  let key: Buffer | null | undefined;
  let updated = 0;
  let skipped = 0;
  for (const event of events ?? []) {
    const encrypted = event.is_encrypted === true;
    let current = event.title;
    if (encrypted) {
      if (key === undefined) key = await getWorkspaceKey(wsId);
      // decryptField returns its input when the title does not decrypt.
      const decrypted = key ? decryptField(event.title, key) : event.title;
      if (!key || (event.title && decrypted === event.title)) {
        skipped += 1;
        continue;
      }
      current = decrypted;
    }
    if (
      current !== previousName &&
      current !== storedTitle(previousName, encrypted)
    ) {
      skipped += 1;
      continue;
    }
    const title = storedTitle(name, encrypted);
    if (current === title) continue;

    const { data: rows, error: updateError } = await admin
      .from('workspace_calendar_events')
      .update({ title: encrypted && key ? encryptField(title, key) : title })
      .eq('id', event.id)
      .eq('ws_id', wsId)
      .eq('provider', MEETING_EVENT.provider)
      .eq('sync_status', MEETING_EVENT.sync_status)
      .eq('is_encrypted', encrypted)
      .eq('scheduling_metadata->>type', MEETING_EVENT.type)
      .eq('scheduling_metadata->>meeting_id', meetingId)
      .eq('title', event.title)
      .select('id');
    if (updateError) throw new Error('linked_calendar_update_failed');
    updated += rows?.length ?? 0;
  }
  return { updated, skipped };
}
