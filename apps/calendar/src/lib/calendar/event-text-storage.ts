import type { TablesUpdate } from '@tuturuuu/types';
import { EncryptionUnavailableError } from '@tuturuuu/utils/encryption';
import {
  encryptEventForStorage,
  getWorkspaceKeyForWrite,
} from '@/lib/workspace-encryption';
import type { NewerProviderText } from './provider-event-text';

const TEXT_FIELDS = ['title', 'description', 'location'] as const;

type EventTextEdit = {
  wsId: string;
  updates: { title?: string; description?: string; location?: string };
  /** The readable event after the edit. */
  event: { title: string; description: string; location: string };
  alreadyEncrypted: boolean;
  workspaceKey: Buffer | null;
};

/** The text columns that an edit writes, in the form the workspace stores. */
export async function storedEventTextUpdate(
  args: EventTextEdit
): Promise<TablesUpdate<'workspace_calendar_events'>> {
  const { wsId, updates, event, alreadyEncrypted, workspaceKey } = args;
  // An event that is stored readable is encrypted as a whole. Otherwise only
  // the changed fields are written, so other text keeps its stored value.
  const fields = TEXT_FIELDS.filter(
    (field) =>
      (workspaceKey && !alreadyEncrypted) || updates[field] !== undefined
  );
  const text: Partial<typeof event> = {};
  for (const field of fields) text[field] = event[field];
  if (!workspaceKey) return text;

  const encrypted = await encryptEventForStorage(wsId, text, workspaceKey);
  const stored: TablesUpdate<'workspace_calendar_events'> = {
    is_encrypted: true,
  };
  for (const field of fields) stored[field] = encrypted[field];
  return stored;
}

/**
 * The same for an edit that also takes newer text from the original of an
 * event. Throws when the workspace has a key that cannot be used.
 */
export async function movedEventTextUpdate(
  edit: EventTextEdit,
  text: NewerProviderText
) {
  const workspaceKey =
    edit.workspaceKey ?? (await getWorkspaceKeyForWrite(edit.wsId));
  if (edit.alreadyEncrypted && !workspaceKey)
    throw new EncryptionUnavailableError();
  return storedEventTextUpdate({
    ...edit,
    updates: { ...edit.updates, ...text },
    event: { ...edit.event, ...text },
    workspaceKey,
  });
}
