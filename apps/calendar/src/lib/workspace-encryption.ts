/**
 * Workspace encryption utilities for API routes
 *
 * Provides helper functions to manage workspace encryption keys
 * and encrypt/decrypt calendar event data transparently.
 *
 * Note: This module requires the workspace_encryption_keys migration to be applied.
 * Until then, encryption will be gracefully disabled.
 */

import type { EncryptedCalendarEventFields } from '@tuturuuu/utils/encryption';
import {
  decryptCalendarEvents,
  decryptField,
  decryptWorkspaceKey,
  encryptCalendarEventFields,
  encryptField,
  EncryptionUnavailableError,
  encryptWorkspaceKey,
  generateWorkspaceKey,
  getMasterKey,
  isEncryptionEnabled,
  isEncryptionRequired,
  resolveWorkspaceKeyState,
  workspaceKeyForWrite,
} from '@tuturuuu/utils/encryption';
import {
  sanitizeLogError,
  sanitizeLogValue,
} from '@tuturuuu/utils/log-sanitizer';
import { clampWorkspaceCalendarPlaintextForEncryptedStorage } from '@/lib/calendar/sync-field-limits';
import {
  checkProviderSyncBudget,
  createSyncAdminClient,
  providerSyncSignal,
} from './calendar/provider-sync-budget';

// Type for events with optional is_encrypted field (backward compatible)
interface CalendarEventMaybeEncrypted {
  id: string;
  title: string;
  description: string;
  location?: string | null;
  is_encrypted?: boolean;
  [key: string]: unknown;
}

/**
 * Helper to extract encrypted_key from Supabase query result.
 * Avoids repeated type assertions throughout the module.
 */
function extractEncryptedKey(data: unknown): string {
  return (data as { encrypted_key: string }).encrypted_key;
}

/**
 * Get or create the encryption key for a workspace
 * Returns the decrypted workspace key ready for use
 */
export async function getOrCreateWorkspaceKey(
  wsId: string
): Promise<Buffer | null> {
  if (!isEncryptionEnabled()) {
    return null;
  }

  try {
    const masterKey = getMasterKey();
    const supabase = await createSyncAdminClient();

    const { data: existingKey, error: selectError } = await supabase
      .from('workspace_encryption_keys')
      .select('encrypted_key')
      .eq('ws_id', wsId)
      .maybeSingle();

    if (selectError) {
      if (providerSyncSignal())
        throw new Error('Calendar encryption key lookup failed');
      // Table might not exist yet
      console.warn('Encryption keys table not available:', selectError.message);
      return null;
    }

    if (existingKey) {
      const key = extractEncryptedKey(existingKey);
      return await decryptWorkspaceKey(key, masterKey);
    }

    // Create new key for this workspace
    const newKey = generateWorkspaceKey();
    const encryptedKey = await encryptWorkspaceKey(newKey, masterKey);

    const { error: insertError } = await supabase
      .from('workspace_encryption_keys')
      .insert({
        ws_id: wsId,
        encrypted_key: encryptedKey,
      } as never);

    if (insertError) {
      if (providerSyncSignal())
        throw new Error('Calendar encryption key creation failed');
      console.error(
        'Failed to create workspace encryption key:',
        sanitizeLogError(insertError)
      );
      return null;
    }

    return newKey;
  } catch (error) {
    if (providerSyncSignal()) throw error;
    console.warn('Encryption not available:', sanitizeLogError(error));
    return null;
  }
}

/**
 * Get the encryption key for a workspace (read-only, does not create)
 */
export async function getWorkspaceKey(wsId: string): Promise<Buffer | null> {
  if (!isEncryptionEnabled()) {
    return null;
  }

  try {
    const masterKey = getMasterKey();
    const supabase = await createSyncAdminClient();

    const { data, error } = await supabase
      .from('workspace_encryption_keys')
      .select('encrypted_key')
      .eq('ws_id', wsId)
      .maybeSingle();

    if (error || !data) {
      if (error && providerSyncSignal())
        throw new Error('Calendar encryption key lookup failed');
      return null;
    }

    const key = extractEncryptedKey(data);
    return await decryptWorkspaceKey(key, masterKey);
  } catch (error) {
    if (providerSyncSignal()) throw error;
    console.warn('Failed to get workspace key:', sanitizeLogError(error));
    return null;
  }
}

async function lookupWorkspaceKeyRow(wsId: string) {
  const supabase = await createSyncAdminClient();
  const { data, error } = await supabase
    .from('workspace_encryption_keys')
    .select('encrypted_key')
    .eq('ws_id', wsId)
    .maybeSingle();
  if (error) throw error;
  return data ? { encrypted_key: extractEncryptedKey(data) } : null;
}

/**
 * The key to encrypt a calendar sync write with. Null means the workspace has
 * no key row. Throws `EncryptionUnavailableError` when the key row cannot be
 * looked up or used, so the caller must not write.
 */
export async function getWorkspaceKeyForWrite(
  wsId: string
): Promise<Buffer | null> {
  return workspaceKeyForWrite(
    await resolveWorkspaceKeyState(wsId, lookupWorkspaceKeyRow)
  );
}

/**
 * Whether the workspace has, or may have, an encryption key row.
 * A failed check counts as present so callers refuse rather than store
 * plaintext for a workspace that may be end-to-end encrypted.
 */
async function workspaceKeyRowMayExist(wsId: string): Promise<boolean> {
  try {
    const supabase = await createSyncAdminClient();
    const { data, error } = await supabase
      .from('workspace_encryption_keys')
      .select('ws_id')
      .eq('ws_id', wsId)
      .maybeSingle();
    return Boolean(error) || data !== null;
  } catch {
    return true;
  }
}

// Helper type to allow nulls for optional fields (since DB allows nulls)
type LooseEncryptedCalendarEventFields = {
  [K in keyof EncryptedCalendarEventFields]?:
    | EncryptedCalendarEventFields[K]
    | null;
};

/**
 * Encrypt calendar event fields before storing
 * If workspaceKey is provided, skips the key lookup: null must then come from
 * getWorkspaceKeyForWrite, which returns it only for a workspace without a key
 * row and throws when the key cannot be looked up or used.
 * Returns all input fields plus is_encrypted flag
 */
export async function encryptEventForStorage<
  T extends LooseEncryptedCalendarEventFields,
>(
  wsId: string,
  event: T,
  workspaceKey?: Buffer | null
): Promise<T & { is_encrypted: boolean }> {
  const key =
    workspaceKey !== undefined
      ? workspaceKey
      : ((await getWorkspaceKeyForWrite(wsId)) ??
        (await getOrCreateWorkspaceKey(wsId)) ??
        // No key was added. Another request may have added one meanwhile.
        (await getWorkspaceKeyForWrite(wsId)));

  if (!key) {
    // A workspace without a key row is not end-to-end encrypted, so its
    // events are stored as plaintext. Where encryption is required, this
    // checks once more that there is no key row.
    if (isEncryptionRequired() && (await workspaceKeyRowMayExist(wsId)))
      throw new EncryptionUnavailableError();
    return { ...event, is_encrypted: false };
  }

  const clampedEvent =
    clampWorkspaceCalendarPlaintextForEncryptedStorage(event);

  // Manually encrypt fields that are present
  // We use encryptField directly instead of encryptCalendarEventFields
  // to support partial updates (encryptCalendarEventFields requires all fields)
  // We also check for null because LooseEncryptedCalendarEventFields allows nulls
  const encryptedTitle =
    clampedEvent.title !== undefined && clampedEvent.title !== null
      ? encryptField(clampedEvent.title, key)
      : undefined;

  const encryptedDescription =
    clampedEvent.description !== undefined && clampedEvent.description !== null
      ? encryptField(clampedEvent.description, key)
      : undefined;

  const encryptedLocation =
    clampedEvent.location !== undefined && clampedEvent.location !== null
      ? encryptField(clampedEvent.location, key)
      : clampedEvent.location; // undefined or null is preserved

  return {
    ...clampedEvent,
    ...(encryptedTitle !== undefined ? { title: encryptedTitle } : {}),
    ...(encryptedDescription !== undefined
      ? { description: encryptedDescription }
      : {}),
    ...(encryptedLocation !== undefined ? { location: encryptedLocation } : {}),
    is_encrypted: true,
  };
}

/**
 * Decrypt calendar events after fetching
 */
export async function decryptEventsFromStorage<
  T extends CalendarEventMaybeEncrypted,
>(events: T[], wsId: string): Promise<T[]> {
  if (!events.length) {
    return events;
  }

  // Check if any events are encrypted
  const hasEncryptedEvents = events.some((e) => e.is_encrypted);
  if (!hasEncryptedEvents) {
    return events;
  }

  const key = await getWorkspaceKey(wsId);

  if (!key) {
    // Most common cause in the calendar app: ENCRYPTION_MASTER_KEY is not set in
    // this app's runtime (it must match apps/web). Without it getWorkspaceKey()
    // returns null and events stay encrypted, so name the env var so ops can act.
    console.error(
      `Encrypted calendar events found for workspace ${sanitizeLogValue(wsId)} but no encryption key is available. ` +
        'Set ENCRYPTION_MASTER_KEY in this app to the same value as apps/web so getWorkspaceKey() can derive the workspace key; ' +
        'returning events undecrypted.'
    );
    return events;
  }

  // Convert to the format expected by decryptCalendarEvents
  // We don't need the complex casting now that decryptCalendarEvents is more flexible
  const decrypted = decryptCalendarEvents(events, key);
  return decrypted;
}

/**
 * Decrypt a single calendar event
 */
export async function decryptEventFromStorage<
  T extends CalendarEventMaybeEncrypted,
>(event: T, wsId: string): Promise<T> {
  if (!event.is_encrypted) {
    return event;
  }

  const key = await getWorkspaceKey(wsId);

  if (!key) {
    console.error(
      'Encrypted event found but no encryption key available for workspace:',
      wsId
    );
    return event;
  }

  const [decrypted] = decryptCalendarEvents([event], key);

  if (!decrypted) {
    // Should never happen as decryptCalendarEvents preserves array length
    return event;
  }

  return decrypted;
}

/**
 * Helper to encrypt a single event.
 * When workspace E2EE is enabled, ALL events get encrypted.
 * The encryptedEventIds set is used only for logging/debugging purposes.
 */
function encryptSingleEvent<
  T extends {
    google_event_id: string;
    title: string;
    description?: string;
    location?: string | null;
  },
>(event: T, key: Buffer): T & { is_encrypted: boolean } {
  const clampedEvent =
    clampWorkspaceCalendarPlaintextForEncryptedStorage(event);
  const encrypted = encryptCalendarEventFields(
    {
      title: clampedEvent.title || '',
      description: clampedEvent.description || '',
      location: clampedEvent.location || undefined,
    },
    key
  );

  return {
    ...clampedEvent,
    title: encrypted.title,
    description: encrypted.description,
    location: encrypted.location ?? null,
    is_encrypted: true,
  };
}

/**
 * Helper to encrypt events when workspace has E2EE enabled.
 * ALL events are encrypted since the workspace key exists.
 * The encryptedEventIds set is used for debugging - to log new inserts
 * that weren't previously encrypted.
 */
function encryptEventsWithKnownIds<
  T extends {
    google_event_id: string;
    title: string;
    description?: string;
    location?: string | null;
  },
>(
  events: T[],
  encryptedEventIds: Set<string>,
  key: Buffer
): (T & { is_encrypted: boolean })[] {
  // Log events NOT in cache (these are new inserts - helpful for debugging)
  const notInCache = events.filter(
    (e) => !encryptedEventIds.has(e.google_event_id)
  );
  if (notInCache.length > 0) {
    console.log('🔍 [E2EE DEBUG] New events (not in cache) being encrypted:', {
      count: notInCache.length,
      cacheSize: encryptedEventIds.size,
      eventIds: notInCache.slice(0, 3).map((e) => e.google_event_id),
    });
  }

  // CRITICAL FIX: When workspace has E2EE enabled, encrypt ALL events
  // Previously this only encrypted events in the cache, leaving new inserts unencrypted
  return events.map((event) => encryptSingleEvent(event, key));
}

/**
 * Encrypt incoming Google Calendar events before upsert
 *
 * This implements "decrypt, compare, re-encrypt" for Google sync:
 * 1. Query which existing events are encrypted
 * 2. For events that are encrypted, encrypt the incoming Google data
 * 3. For events that are not encrypted, leave them as plaintext
 *
 * This allows Google Calendar updates to flow through while maintaining encryption.
 * Throws `EncryptionUnavailableError` when the workspace has a key it cannot use.
 *
 * @param wsId - Workspace ID
 * @param events - Events from Google Calendar to process
 * @param preCachedEncryptedIds - Optional pre-cached set of encrypted event IDs (to avoid race conditions with parallel deletes)
 */
export async function encryptGoogleSyncEvents<
  T extends {
    google_event_id: string;
    title: string;
    description?: string;
    location?: string | null;
  },
>(
  wsId: string,
  events: T[],
  preCachedEncryptedIds?: Set<string>
): Promise<(T & { is_encrypted?: boolean })[]> {
  if (events.length === 0) {
    return events;
  }

  const key = await getWorkspaceKeyForWrite(wsId);
  if (!key) {
    // No encryption key = don't encrypt
    return events;
  }

  // If pre-cached IDs are provided, use them directly (avoids race condition with parallel deletes)
  if (preCachedEncryptedIds && preCachedEncryptedIds.size > 0) {
    console.log('🔍 [E2EE DEBUG] Using pre-cached encrypted IDs:', {
      count: preCachedEncryptedIds.size,
    });
    return encryptEventsWithKnownIds(events, preCachedEncryptedIds, key);
  }

  const supabase = await createSyncAdminClient();

  // Get all google_event_ids from incoming events
  const googleEventIds = events
    .map((e) => e.google_event_id)
    .filter((id): id is string => !!id);

  if (googleEventIds.length === 0) {
    return events.map((event) => encryptSingleEvent(event, key));
  }

  // Query which events are currently encrypted in the database
  // Batch the query to avoid URL length limits (max ~100 IDs per query)
  const BATCH_SIZE = 100;
  const allExistingEvents: Array<{
    google_event_id: string | null;
    is_encrypted: boolean | null;
  }> = [];

  for (let i = 0; i < googleEventIds.length; i += BATCH_SIZE) {
    checkProviderSyncBudget();
    const batchIds = googleEventIds.slice(i, i + BATCH_SIZE);
    const { data: batchEvents, error } = await supabase
      .from('workspace_calendar_events')
      .select('google_event_id, is_encrypted')
      .eq('ws_id', wsId)
      .in('google_event_id', batchIds);

    if (error) {
      console.warn(
        `Failed to check encrypted events batch ${i / BATCH_SIZE + 1}:`,
        sanitizeLogError(error)
      );
      // Continue with other batches instead of returning early
      continue;
    }

    if (batchEvents) {
      allExistingEvents.push(...batchEvents);
    }
  }

  // Debug: Log events that exist in DB but are NOT encrypted
  const existingButNotEncrypted = allExistingEvents
    .filter((e) => e.is_encrypted !== true)
    .map((e) => e.google_event_id);

  if (existingButNotEncrypted.length > 0) {
    console.log('⚠️ [E2EE DEBUG] Events in DB but NOT encrypted:', {
      count: existingButNotEncrypted.length,
      ids: existingButNotEncrypted.slice(0, 5), // First 5 for brevity
    });
  }

  // Debug: Count events NOT found in DB at all (new inserts)
  const allExistingIds = new Set(
    allExistingEvents.map((e) => e.google_event_id)
  );
  const notInDb = events.filter((e) => !allExistingIds.has(e.google_event_id));
  if (notInDb.length > 0) {
    console.log('🔍 [E2EE DEBUG] New events (not in DB) being encrypted:', {
      count: notInDb.length,
      ids: notInDb.slice(0, 5).map((e) => e.google_event_id),
    });
  }

  // CRITICAL FIX: When workspace has E2EE enabled (key exists), encrypt ALL events
  // This includes new inserts that weren't previously in the database
  return events.map((event) => encryptSingleEvent(event, key));
}

// Re-export decryptField for direct field decryption
export { decryptField };
