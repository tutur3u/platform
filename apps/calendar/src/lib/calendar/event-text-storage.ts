import type { TablesUpdate } from '@tuturuuu/types';
import { encryptEventForStorage } from '@/lib/workspace-encryption';

const TEXT_FIELDS = ['title', 'description', 'location'] as const;

/** The text columns that an edit writes, in the form the workspace stores. */
export async function storedEventTextUpdate(args: {
  wsId: string;
  updates: { title?: string; description?: string; location?: string };
  /** The readable event after the edit. */
  event: { title: string; description: string; location: string };
  alreadyEncrypted: boolean;
  workspaceKey: Buffer | null;
}): Promise<TablesUpdate<'workspace_calendar_events'>> {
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
