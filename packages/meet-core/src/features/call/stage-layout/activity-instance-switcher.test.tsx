// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import {
  EMPTY_LIVE_ACTIVITIES_SNAPSHOT,
  type LiveActivitiesHost,
  type LiveActivityCommand,
  type MeetRealtimeClientMessage,
} from '@tuturuuu/realtime/meet';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import vietnamese from '../../../../../../apps/meet/messages/vi.json';
import {
  closeLiveActivitiesRoom,
  liveActivitiesRoom,
} from '../tools/live-activities/activities-store';

type Card = { front: string; back: string };
type Instance = {
  id: string;
  seriesKey: string;
  meetingId: string | null;
  activityKind: 'live-flashcards';
  title: string;
  externalResourceId: string | null;
  metadata: Record<string, unknown>;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  lastUsedAt: string;
};

const server = vi.hoisted(() => ({
  instances: [] as Instance[],
  manage: true,
  updates: [] as Array<Record<string, unknown>>,
  error: vi.fn(),
}));

vi.mock('@tuturuuu/internal-api/meet-call', () => ({
  listMeetActivityInstances: vi.fn(async () => ({
    canManage: server.manage,
    seriesKey: 'meeting:m',
    activeInstanceId: server.instances.find((i) => i.isActive)?.id ?? null,
    instances: server.instances.map((item) => ({ ...item })),
  })),
  updateMeetActivityInstances: vi.fn(
    async (_meetingId: string, action: Record<string, unknown>) => {
      server.updates.push(action);
      const find = (id: unknown) => {
        const item = server.instances.find((i) => i.id === id);
        if (!item) throw new Error('missing instance');
        return item;
      };
      if (action.action === 'switch') {
        for (const item of server.instances)
          item.isActive = item.id === action.instanceId;
        return { instance: { ...find(action.instanceId) } };
      }
      if (action.action === 'update') {
        const item = find(action.instanceId);
        item.metadata = action.metadata as Record<string, unknown>;
        return { instance: { ...item } };
      }
      throw new Error(`unexpected action ${String(action.action)}`);
    }
  ),
}));
vi.mock('@tuturuuu/ui/sonner', () => ({ toast: { error: server.error } }));

import { ActivityInstanceSwitcher } from './activity-instance-switcher';

const MEETING_ID = 'deck-switch-test';
const A = '00000000-0000-4000-8000-0000000000a1';
const B = '00000000-0000-4000-8000-0000000000b2';
const t = messages.meet.call.activity_instances;
const AI_DECK: Card[] = [
  { front: 'Heart', back: 'Pumps blood' },
  { front: 'Lungs', back: 'Exchange gases' },
  { front: 'Veins', back: 'Return blood' },
];
const BIO_DECK: Card[] = [{ front: 'Cell', back: 'Unit of life' }];

const instance = (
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

const commands: LiveActivityCommand[] = [];
let idCounter = 0;

/** The room as the realtime service keeps it: a set issues new card ids. */
function broadcastDeck(cards: Card[]) {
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

function openRoom(manager: boolean, cards: Card[]) {
  const room = liveActivitiesRoom(MEETING_ID);
  room.setManager(manager);
  let readId: string | undefined;
  room.open((message: MeetRealtimeClientMessage) => {
    if (message.type === 'activity.read') readId = message.requestId;
    if (message.type === 'activity.command') {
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

function roomFronts() {
  return liveActivitiesRoom(MEETING_ID)
    .read()
    .snapshot.flashcards.cards.map(({ front }) => front);
}

function renderSwitcher(canManage: boolean) {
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

const trigger = (title: string) =>
  screen.findByRole('button', {
    name: t.deck_switcher_label.replace('{title}', title),
  });

async function switchTo(from: string, to: string) {
  fireEvent.click(await trigger(from));
  fireEvent.click(
    within(await screen.findByRole('list')).getByRole('button', {
      name: new RegExp(to),
    })
  );
  await trigger(to);
}

beforeEach(() => {
  commands.length = 0;
  server.updates.length = 0;
  server.manage = true;
  server.error.mockReset();
});

afterEach(() => {
  cleanup();
  closeLiveActivitiesRoom(MEETING_ID);
});

it('replaces the room deck on every switch, including back to a saved deck and to an empty one', async () => {
  // "AI" holds the room's deck; "Flashcards" was saved before any card.
  server.instances = [
    instance(A, 'AI', null, true),
    instance(B, 'Flashcards', null, false),
  ];
  openRoom(true, AI_DECK);
  renderSwitcher(true);
  expect((await trigger('AI')).textContent).toContain(
    t.deck_trigger.replace('{title}', 'AI')
  );

  // A -> B: the AI deck is saved on AI, and the empty deck empties the room.
  await switchTo('AI', 'Flashcards');
  await waitFor(() => expect(roomFronts()).toEqual([]));
  expect(server.instances[0]?.metadata).toEqual({ cards: AI_DECK });
  expect(commands.at(-1)).toEqual({ kind: 'flashcards.set', cards: [] });

  // The host builds a deck on B.
  liveActivitiesRoom(MEETING_ID).send({
    kind: 'flashcards.set',
    cards: BIO_DECK,
  });
  await waitFor(() => expect(roomFronts()).toEqual(['Cell']));

  // B -> A: B keeps its own cards and the room shows the AI deck again.
  await switchTo('Flashcards', 'AI');
  await waitFor(() =>
    expect(roomFronts()).toEqual(['Heart', 'Lungs', 'Veins'])
  );
  expect(server.instances[1]?.metadata).toEqual({ cards: BIO_DECK });
  expect(server.instances[0]?.metadata).toEqual({ cards: AI_DECK });

  // A -> B again restores B's deck rather than leaving AI's on screen.
  await switchTo('AI', 'Flashcards');
  await waitFor(() => expect(roomFronts()).toEqual(['Cell']));
  expect(server.error).not.toHaveBeenCalled();

  // Each deck lists its card count and which one the room sees.
  fireEvent.click(await trigger('Flashcards'));
  const [ai, current] = await screen.findAllByRole('listitem');
  expect(current?.textContent).toContain('Flashcards');
  expect(current?.querySelector('button')?.getAttribute('aria-current')).toBe(
    'true'
  );
  expect(current?.textContent).toContain('1 card');
  expect(current?.textContent).toContain(t.room_showing);
  expect(ai?.textContent).toContain('3 cards');
  expect(ai?.textContent).not.toContain(t.room_showing);
});

it('keeps the room deck when the current deck cannot be saved', async () => {
  server.instances = [
    instance(A, 'AI', null, true),
    instance('missing-ignored', 'Ghost', null, false),
  ];
  openRoom(true, AI_DECK);
  renderSwitcher(true);
  const open = await trigger('AI');
  // Saving onto an instance the server no longer has fails the switch.
  server.instances[0]!.id = '00000000-0000-4000-8000-00000000dead';
  fireEvent.click(open);
  fireEvent.click(
    within(await screen.findByRole('list')).getByRole('button', {
      name: /Ghost/,
    })
  );
  await waitFor(() => expect(server.error).toHaveBeenCalled());
  expect(roomFronts()).toEqual(['Heart', 'Lungs', 'Veins']);
  expect(commands).toEqual([]);
});

it('shows participants the deck the host switched the room to', async () => {
  server.manage = false;
  server.instances = [
    instance(A, 'AI', AI_DECK, true),
    instance(B, 'Flashcards', BIO_DECK, false),
  ];
  openRoom(false, AI_DECK);
  renderSwitcher(false);
  await trigger('AI');

  // The host switches: the server marks B active and the room gets B's cards.
  for (const item of server.instances) item.isActive = item.id === B;
  act(() => broadcastDeck(BIO_DECK));
  await trigger('Flashcards');
  expect(roomFronts()).toEqual(['Cell']);

  // And back again.
  for (const item of server.instances) item.isActive = item.id === A;
  act(() => broadcastDeck(AI_DECK));
  await trigger('AI');
  expect(commands).toEqual([]);
});

it('ships every deck switcher string in Vietnamese', () => {
  const vi = vietnamese.meet.call.activity_instances as Record<string, string>;
  for (const key of Object.keys(t)) expect(vi[key], key).toBeTruthy();
});
