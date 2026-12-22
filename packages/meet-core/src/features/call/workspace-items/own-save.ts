'use client';

import {
  getMeetWorkspaceItemContent,
  type MeetWorkspaceItemSaveResult,
} from '@tuturuuu/internal-api/meet-call';

/** Stored JSON does not keep key order, so equal content compares sorted. */
function canonicalJson(value: unknown) {
  return JSON.stringify(value, (_key, entry: unknown) =>
    entry && typeof entry === 'object' && !Array.isArray(entry)
      ? Object.fromEntries(
          Object.entries(entry).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        )
      : entry
  );
}

async function contentDigest(value: unknown) {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(canonicalJson(value))
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0')
  ).join('');
}

/** What an editor saves on top of: a Doc's time or an Office revision. */
export type SaveBase = { updatedAt: string | null } | { revision: number };

/** The stored copy of an item: its base and its body. */
async function readStored(
  meetingId: string,
  instanceId: string,
  signal?: AbortSignal
): Promise<{ base: SaveBase; body: unknown }> {
  const stored = await getMeetWorkspaceItemContent(
    meetingId,
    instanceId,
    undefined,
    signal
  );
  if (stored.app !== 'docs')
    return {
      base: { revision: stored.item.revision },
      body: stored.item.content,
    };
  let body: unknown = stored.document.content;
  try {
    body = JSON.parse(stored.document.content ?? 'null');
  } catch {
    // Plain text is never a body this editor sent.
  }
  return { base: { updatedAt: stored.document.updatedAt }, body };
}

/**
 * Saves whose answer never arrived. One of them may be the stored copy, and
 * the next save is then refused as a conflict with this person's own work.
 * `send` recognizes that copy and saves once more on top of it. Any other
 * stored copy is someone else's and stays a conflict.
 */
export function createOwnSaves(meetingId: string, instanceId: string) {
  const unanswered = new Set<string>();
  return {
    async send(
      body: unknown,
      write: () => Promise<MeetWorkspaceItemSaveResult>,
      adopt: (base: SaveBase) => void,
      signal?: AbortSignal
    ): Promise<MeetWorkspaceItemSaveResult> {
      try {
        let result = await write();
        if (
          result.status === 'conflict' &&
          result.code !== 'DOCS_ROOM_ACTIVE' &&
          unanswered.size > 0
        ) {
          const stored = await readStored(meetingId, instanceId, signal);
          if (unanswered.has(await contentDigest(stored.body))) {
            adopt(stored.base);
            result = await write();
          }
        }
        if (result.status === 'saved') unanswered.clear();
        return result;
      } catch (error) {
        const digest = await contentDigest(body).catch(() => null);
        if (digest) unanswered.add(digest);
        throw error;
      }
    },
  };
}
