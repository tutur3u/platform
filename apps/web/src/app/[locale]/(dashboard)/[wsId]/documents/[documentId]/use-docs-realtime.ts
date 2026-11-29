'use client';

import {
  InternalApiError,
  joinWorkspaceDocumentRoom,
} from '@tuturuuu/internal-api';
import { RealtimeChannel } from '@tuturuuu/realtime/channels';
import {
  collaborationColor,
  DocsDocumentProvider,
  type DocsSyncState,
  Y,
} from '@tuturuuu/realtime/documents';
import { useEffect, useState } from 'react';

type Room = {
  provider: DocsDocumentProvider;
  user: { id: string; name: string; color: string } | undefined;
  status: DocsSyncState;
  loaded: boolean;
  unsent: boolean;
};

export function useDocsRealtime(
  enabled: boolean,
  workspace: string,
  document: string
) {
  const [room, setRoom] = useState<Room | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    let ticket: string | undefined;
    let epoch: string | undefined;
    let user: Room['user'] | undefined;
    const doc = new Y.Doc();
    const channel = new RealtimeChannel(
      `docs:${document}`,
      { maxReconnectAttempts: 4, terminalCloseCodes: [1008, 1009] },
      async (renewal) => {
        try {
          const data = await joinWorkspaceDocumentRoom(
            workspace,
            document,
            renewal ? ticket : undefined
          );
          if (epoch && data.epoch !== epoch) {
            provider.unavailable();
            throw new Error('Docs room changed');
          }
          epoch = data.epoch;
          ticket = data.token;
          user ??= {
            id: data.actor,
            name: data.actor.slice(0, 6),
            color: collaborationColor(data.actor),
          };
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
  }, [enabled, workspace, document]);

  return enabled ? room : null;
}
