'use client';

import { joinWorkspaceDocumentRoom } from '@tuturuuu/internal-api/documents';
import { InternalApiError } from '@tuturuuu/internal-api/client';
import { RealtimeChannel } from '@tuturuuu/realtime/channels';
import {
  collaborationColor,
  DocsDocumentProvider,
  type DocsSyncState,
  Y,
} from '@tuturuuu/realtime/documents';
import { useEffect, useState } from 'react';

export interface MeetDocsRoom {
  provider: DocsDocumentProvider;
  /** Caret identity; the editor adds the name. */
  user: { id: string; color: string } | undefined;
  status: DocsSyncState;
  loaded: boolean;
  unsent: boolean;
}

/**
 * Joins a Doc's live room, the same room the Docs app edits. A refused or
 * changed room marks the provider unavailable so the editor turns
 * read-only instead of diverging.
 */
export function useMeetDocsRoom(
  enabled: boolean,
  wsId: string,
  documentId: string
) {
  const [room, setRoom] = useState<MeetDocsRoom | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    let ticket: string | undefined;
    let epoch: string | undefined;
    let user: MeetDocsRoom['user'] | undefined;
    const doc = new Y.Doc();
    const channel = new RealtimeChannel(
      `docs:${documentId}`,
      { maxReconnectAttempts: 4, terminalCloseCodes: [1008, 1009] },
      async (renewal) => {
        try {
          const data = await joinWorkspaceDocumentRoom(
            wsId,
            documentId,
            renewal ? ticket : undefined
          );
          if (epoch && data.epoch !== epoch) {
            provider.unavailable();
            throw new Error('Docs room changed');
          }
          epoch = data.epoch;
          ticket = data.token;
          user ??= { id: data.actor, color: collaborationColor(data.actor) };
          return { ...data, user: { id: data.actor, user_metadata: {} } };
        } catch (error) {
          if (error instanceof InternalApiError && error.status < 500)
            provider.unavailable();
          throw error;
        }
      }
    );
    const provider = new DocsDocumentProvider(
      doc,
      channel,
      (status, loaded, unsent) => {
        if (live) setRoom({ provider, user, status, loaded, unsent });
      }
    );
    return () => {
      live = false;
      provider.destroy();
      doc.destroy();
    };
  }, [enabled, wsId, documentId]);

  return enabled ? room : null;
}
