import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';
import {
  encryptField,
  resolveWorkspaceKeyState,
  workspaceKeyForWrite,
} from '@tuturuuu/utils/encryption';
import {
  clampWorkspaceCalendarPlaintextForEncryptedStorage,
  sanitizeWorkspaceCalendarEventFields,
} from '@tuturuuu/utils/encryption/event-text-limits';

type ImportedEventText = {
  title: string;
  description: string;
  location: string;
};

/**
 * The key to store imported events with. Null means the workspace has no key
 * row. Throws `EncryptionUnavailableError` when the key row cannot be looked
 * up or used, so the caller must not import anything.
 */
export async function getImportWorkspaceKey(
  client: TypedSupabaseClient,
  wsId: string
): Promise<Buffer | null> {
  return workspaceKeyForWrite(
    await resolveWorkspaceKeyState(wsId, async (id) => {
      const { data, error } = await client
        .from('workspace_encryption_keys')
        .select('encrypted_key')
        .eq('ws_id', id)
        .maybeSingle();
      if (error) throw error;
      return data;
    })
  );
}

/** Give imported events the form in which the workspace stores event text. */
export function prepareImportedEvents<T extends ImportedEventText>(
  events: T[],
  workspaceKey: Buffer | null
): (T & { is_encrypted: boolean })[] {
  return events.map((event) => {
    if (!workspaceKey)
      return {
        ...sanitizeWorkspaceCalendarEventFields(event),
        is_encrypted: false,
      };
    const text = clampWorkspaceCalendarPlaintextForEncryptedStorage(event);
    return {
      ...text,
      title: encryptField(text.title, workspaceKey),
      description: encryptField(text.description, workspaceKey),
      location: encryptField(text.location, workspaceKey),
      is_encrypted: true,
    };
  });
}
