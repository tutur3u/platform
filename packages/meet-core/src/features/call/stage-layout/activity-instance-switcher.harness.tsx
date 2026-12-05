import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import {
  EMPTY_LIVE_ACTIVITIES_SNAPSHOT,
  type LiveActivitiesHost,
  type LiveActivityCommand,
  type MeetRealtimeClientMessage,
} from '@tuturuuu/realtime/meet';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import {
  closeLiveActivitiesRoom,
  liveActivitiesRoom,
} from '../tools/live-activities/activities-store';
import { ActivityInstanceSwitcher } from './activity-instance-switcher';
import {
  type Card,
  type Instance,
  server,
} from './activity-instance-switcher.server-mock';

/**
 * Shared room and picker helpers for the deck switcher tests. Each test file
 * mocks the internal API and toasts with `activity-instance-switcher.server-mock`
 * and calls `setupSwitcherHarness()`.
 */
export const MEETING_ID = 'deck-switch-test';
export const A = '00000000-0000-4000-8000-0000000000a1';
export const B = '00000000-0000-4000-8000-0000000000b2';
export const t = messages.meet.call.activity_instances;
export const AI_DECK: Card[] = [
  { front: 'Heart', back: 'Pumps blood' },
  { front: 'Lungs', back: 'Exchange gases' },
  { front: 'Veins', back: 'Return blood' },
];
export const BIO_DECK: Card[] = [{ front: 'Cell', back: 'Unit of life' }];

export const instance = (
  id: string,
  title: string,
  cards: Card[] | null,
  isActive: boolean
): Instance => ({
  id,
  seriesKey: 'meeting:m',
  meetingId: MEETING_ID,
  activityKind: 'live-flashcards',
  title,
  externalResourceId: null,
  metadata: cards ? { cards } : {},
  isActive,
  createdAt: '2026-12-04T00:00:00.000Z',
  updatedAt: '2026-12-04T00:00:00.000Z',
  lastUsedAt: '2026-12-04T00:00:00.000Z',
});

export const commands: LiveActivityCommand[] = [];
/** When set, the room socket refuses commands, as a dropped socket does. */
export const roomControl = { refuseCommands: false };
let idCounter = 0;

/** The room as the realtime service keeps it: a set issues new card ids. */
export function broadcastDeck(cards: Card[]) {
  const room = liveActivitiesRoom(MEETING_ID);
  const deck = cards.map((card) => ({
    id: `00000000-0000-4000-8000-${String((idCounter += 1)).padStart(12, '0')}`,
    ...card,
  }));
  const host: LiveActivitiesHost = {
    assessment: { responses: [], answers: {} },
    flashcards: { cards: deck, progress: [] },
    game: { rounds: [] },
    icebreaker: { hidden: [] },
  };
  room.receive({
    type: 'activity.snapshot',
    snapshot: {
      ...EMPTY_LIVE_ACTIVITIES_SNAPSHOT,
      flashcards: {
        cards: deck.map(({ id, front }) => ({ id, front })),
        index: 0,
        flipped: false,
      },
    },
  });
  room.receive({ type: 'activity.host', host });
}

export function openRoom(manager: boolean, cards: Card[]) {
  const room = liveActivitiesRoom(MEETING_ID);
  room.setManager(manager);
  let readId: string | undefined;
  room.open((message: MeetRealtimeClientMessage) => {
    if (message.type === 'activity.read') readId = message.requestId;
    if (message.type === 'activity.command') {
      if (roomControl.refuseCommands) return false;
      commands.push(message.command);
      if (message.command.kind === 'flashcards.set') {
        const next = message.command.cards;
        queueMicrotask(() => broadcastDeck(next));
      }
    }
    return true;
  });
  room.receive({
    type: 'activity.snapshot',
    snapshot: EMPTY_LIVE_ACTIVITIES_SNAPSHOT,
    requestId: readId,
  });
  broadcastDeck(cards);
}

export function roomFronts() {
  return liveActivitiesRoom(MEETING_ID)
    .read()
    .snapshot.flashcards.cards.map(({ front }) => front);
}

export function renderSwitcher(canManage: boolean) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={messages}>
        <ActivityInstanceSwitcher
          meetingId={MEETING_ID}
          accountId="account"
          activityId="tool:live-flashcards"
          activityLabel="Flashcards"
          canManage={canManage}
          enabled
        />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

export const trigger = (title: string) =>
  screen.findByRole('button', {
    name: t.deck_switcher_label.replace('{title}', title),
  });

export const rowOf = (title: string) =>
  screen
    .getAllByRole('listitem')
    .find((item) => item.textContent?.includes(title)) as HTMLElement;

export async function switchTo(from: string, to: string) {
  fireEvent.click(await trigger(from));
  await screen.findByRole('list');
  fireEvent.click(within(rowOf(to)).getAllByRole('button')[0]!);
  await trigger(to);
}

export function setupSwitcherHarness() {
  beforeEach(() => {
    commands.length = 0;
    roomControl.refuseCommands = false;
    server.updates.length = 0;
    server.manage = true;
    server.failSwitchTo = null;
    server.failArchive = false;
    server.error.mockReset();
  });

  afterEach(() => {
    cleanup();
    closeLiveActivitiesRoom(MEETING_ID);
  });
}

export async function openMenu(title: string, current: string) {
  fireEvent.click(await trigger(current));
  await screen.findByRole('list');
  const menu = within(rowOf(title)).getByRole('button', {
    name: t.deck_actions.replace('{title}', title),
  });
  fireEvent.keyDown(menu, { key: 'Enter' });
  return screen.findByRole('menu');
}

export const listedTitles = () =>
  screen
    .getAllByRole('listitem')
    .flatMap((item) => item.querySelector('[data-instance-title]') ?? [])
    .map((title) => title.textContent ?? '');

export { server };
export type { Card, Instance };
