'use client';
import { useQuery } from '@tanstack/react-query';
import type { ProgrammingCollaborationJoin } from '@tuturuuu/internal-api/playgrounds';
import {
  type CollaborationPresence,
  ProgrammingCollaborationClient,
  programmingDocumentSnapshot,
} from '@tuturuuu/realtime';
import { useEffect, useRef, useState } from 'react';
/**
 * Joins a code room. `permissionsKey` names the caller's current permissions: when
 * a host changes them the ticket is minted again at once, so a new role holds
 * without waiting for the refresh interval.
 */
export function useProgrammingRoom(
  key: string,
  join: () => Promise<ProgrammingCollaborationJoin>,
  permissionsKey?: string
) {
  // Bumped when the room drops an edit: a fresh document resyncs from the room.
  const [generation, setGeneration] = useState(0);
  const ticket = useQuery({
    queryKey: ['programming-room-ticket', key, permissionsKey ?? ''],
    queryFn: join,
    // A permission change mints a new ticket without blanking the room; a
    // different room never borrows another room's ticket.
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === key ? previous : undefined,
    refetchInterval: 45_000,
    refetchOnWindowFocus: true,
    retry: false,
    gcTime: 0,
  });
  const [status, setStatus] = useState<'connecting' | 'open' | 'offline'>(
    'connecting'
  );
  const [presence, setPresence] = useState<CollaborationPresence[]>([]);
  const [snapshot, setSnapshot] = useState<{
    files: { path: string; content: string }[];
    command: string;
  }>({ files: [], command: '' });
  const [saveError, setSaveError] = useState(false);
  const [savedRevision, setSavedRevision] = useState<number | null>(null);
  const [client, setClient] = useState<ProgrammingCollaborationClient | null>(
    null
  );
  // The room key is an isolation boundary even when the transport implementation is identical.
  useEffect(() => {
    setStatus('connecting');
    setPresence([]);
    setSnapshot({ files: [], command: '' });
    setSavedRevision(null);
    setSaveError(false);
    const instance = new ProgrammingCollaborationClient((event) => {
      if (event.status) setStatus(event.status);
      if (event.presence) setPresence(event.presence);
      if (event.saveError !== undefined) setSaveError(event.saveError);
      if (event.savedRevision !== undefined)
        setSavedRevision(event.savedRevision);
      if (event.access === 'rejected') setGeneration((value) => value + 1);
      if (event.access) void refetchTicket.current();
    });
    setClient(instance);
    const changed = () => {
      setSnapshot(programmingDocumentSnapshot(instance.doc));
      setSavedRevision(null);
    };
    instance.doc.on('update', changed);
    return () => {
      instance.doc.off('update', changed);
      instance.destroy();
    };
  }, [key, generation]);
  const refetchTicket = useRef(ticket.refetch);
  refetchTicket.current = ticket.refetch;
  useEffect(() => {
    if (ticket.data && client)
      client.connect(ticket.data.endpoint, ticket.data.token);
  }, [client, ticket.data]);
  return {
    client,
    ticket,
    snapshot,
    status,
    presence,
    saveError,
    savedRevision,
  };
}
