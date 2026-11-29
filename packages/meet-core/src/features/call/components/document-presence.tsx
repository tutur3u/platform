'use client';
import {
  type Awareness,
  MIRA_DOCUMENT_USER_ID,
  type MiraAwareness,
  readMiraAwareness,
} from '@tuturuuu/realtime/documents';
import { useTranslations } from 'next-intl';
import { useMemo, useSyncExternalStore } from 'react';
import {
  PresenceAvatar,
  PresenceTooltip,
} from '../stage-layout/presence-avatar';
import { MiraDocumentPresenceChip } from './document-mira-presence';

export type DocumentCollaborator = {
  id: string;
  name: string;
  /** Present only for the server-published Mira client. */
  mira?: MiraAwareness;
};
type Collaborator = DocumentCollaborator;
const EMPTY: readonly Collaborator[] = [];

/**
 * Reads human collaborators and Mira. Mira is accepted only from the reserved
 * client with the identity browsers cannot claim; anything else named Mira is
 * an ordinary participant.
 */
export function readDocumentCollaborators(awareness: Awareness) {
  const users = new Map<string, Collaborator>();
  for (const [clientId, state] of awareness.getStates()) {
    const mira = readMiraAwareness(clientId, state);
    if (mira) {
      users.set(MIRA_DOCUMENT_USER_ID, {
        id: MIRA_DOCUMENT_USER_ID,
        name: 'Mira',
        mira,
      });
      continue;
    }
    const user: unknown = state.user;
    if (!user || typeof user !== 'object') continue;
    const { id, name } = user as Record<string, unknown>;
    if (
      typeof id !== 'string' ||
      !id.trim() ||
      id === MIRA_DOCUMENT_USER_ID ||
      id.length > 128 ||
      typeof name !== 'string' ||
      !name.trim() ||
      name.length > 200
    )
      continue;
    users.set(id, { id, name: name.trim() });
  }
  return [...users.values()].sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * Awareness belongs to the active document provider, never the meeting roster.
 * `showPeople={false}` leaves only the Mira status chip: the shared activity
 * presence row in the pane header already shows who is in the document.
 */
export function DocumentPresence({
  awareness,
  connected,
  showPeople = true,
}: {
  awareness: Awareness;
  connected: boolean;
  showPeople?: boolean;
}) {
  const t = useTranslations('meet.collaboration');
  const store = useMemo(() => {
    let snapshot: readonly Collaborator[] =
      readDocumentCollaborators(awareness);
    return {
      getSnapshot: () => snapshot,
      subscribe: (notify: () => void) => {
        const update = () => {
          snapshot = readDocumentCollaborators(awareness);
          notify();
        };
        awareness.on('change', update);
        update();
        return () => awareness.off('change', update);
      },
    };
  }, [awareness]);
  const users = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    () => EMPTY
  );
  const mira = users.find((user) => user.mira)?.mira;
  const people = users.filter((user) => !user.mira);
  if (!connected || !users.length) return null;
  if (!showPeople || !people.length)
    return mira ? <MiraDocumentPresenceChip source={mira.source} /> : null;
  return (
    <div className="flex min-w-0 shrink-0 items-center gap-2">
      <PeopleStack
        people={people}
        label={t('document_presence', { count: people.length })}
      />
      {mira && <MiraDocumentPresenceChip source={mira.source} />}
    </div>
  );
}

function PeopleStack({
  people: users,
  label,
}: {
  people: readonly Collaborator[];
  label: string;
}) {
  return (
    <ul className="flex shrink-0 items-center -space-x-2" aria-label={label}>
      {users.slice(0, 4).map((user) => (
        <li key={user.id}>
          <PresenceAvatar
            person={{ displayName: user.name }}
            className="size-7 border-2 border-background"
            fallbackClassName="text-xs"
          />
        </li>
      ))}
      {users.length > 4 && (
        <li>
          <PresenceTooltip
            label={users
              .slice(4)
              .map((user) => user.name)
              .join(', ')}
            content={users
              .slice(4)
              .map((user) => user.name)
              .join(', ')}
            className="border bg-background px-1.5 text-xs"
          >
            +{users.length - 4}
          </PresenceTooltip>
        </li>
      )}
    </ul>
  );
}
