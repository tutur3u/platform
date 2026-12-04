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
  /** Fails a switch to this instance, as a dropped request does. */
  failSwitchTo: null as string | null,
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
        if (action.instanceId === server.failSwitchTo)
          throw new Error('switch failed');
        for (const item of server.instances)
          item.isActive = item.id === action.instanceId;
        return { instance: { ...find(action.instanceId) } };
      }
      if (action.action === 'update') {
        const item = find(action.instanceId);
        if (
          action.expectedActiveInstanceId &&
          server.instances.find((i) => i.isActive)?.id !==
            action.expectedActiveInstanceId
        )
          throw Object.assign(new Error('Activity instance changed'), {
            status: 409,
          });
        if (action.metadata)
          item.metadata = action.metadata as Record<string, unknown>;
        const patch = (action.metadataPatch ?? {}) as Record<string, unknown>;
        item.metadata = { ...item.metadata, ...patch };
        for (const [key, value] of Object.entries(patch))
          if (value === null) delete item.metadata[key];
        if (action.title) item.title = action.title as string;
        return { instance: { ...item } };
      }
      if (action.action === 'create') {
        for (const item of server.instances) item.isActive = false;
        const created = {
          id: `00000000-0000-4000-8000-${String(server.instances.length + 1).padStart(12, '0')}`,
          seriesKey: 'meeting:m',
          meetingId: 'deck-switch-test',
          activityKind: 'live-flashcards' as const,
          title: action.title as string,
          externalResourceId: null,
          metadata: action.metadata as Record<string, unknown>,
          isActive: true,
          createdAt: '2026-12-04T00:00:00.000Z',
          updatedAt: '2026-12-04T00:00:00.000Z',
          lastUsedAt: '2026-12-04T00:00:00.000Z',
        };
        server.instances.push(created);
        return { instance: { ...created } };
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
/** When set, the room socket refuses commands, as a dropped socket does. */
let refuseCommands = false;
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
      if (refuseCommands) return false;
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

const rowOf = (title: string) =>
  screen
    .getAllByRole('listitem')
    .find((item) => item.textContent?.includes(title)) as HTMLElement;

async function switchTo(from: string, to: string) {
  fireEvent.click(await trigger(from));
  await screen.findByRole('list');
  fireEvent.click(within(rowOf(to)).getAllByRole('button')[0]!);
  await trigger(to);
}

beforeEach(() => {
  commands.length = 0;
  refuseCommands = false;
  server.updates.length = 0;
  server.manage = true;
  server.failSwitchTo = null;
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
  expect(commands.at(-1)).toEqual({
    kind: 'flashcards.set',
    cards: [],
    deck: B,
  });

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
  await screen.findByRole('list');
  fireEvent.click(within(rowOf('Ghost')).getAllByRole('button')[0]!);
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

async function openMenu(title: string, current: string) {
  fireEvent.click(await trigger(current));
  await screen.findByRole('list');
  const menu = within(rowOf(title)).getByRole('button', {
    name: t.deck_actions.replace('{title}', title),
  });
  fireEvent.keyDown(menu, { key: 'Enter' });
  return screen.findByRole('menu');
}

const listedTitles = () =>
  screen
    .getAllByRole('listitem')
    .flatMap((item) => item.querySelector('[data-instance-title]') ?? [])
    .map((title) => title.textContent ?? '');

it('renames a deck in place', async () => {
  server.instances = [
    instance(A, 'AI', AI_DECK, true),
    instance(B, 'Flashcards', BIO_DECK, false),
  ];
  openRoom(true, AI_DECK);
  renderSwitcher(true);
  const menu = await openMenu('Flashcards', 'AI');
  fireEvent.click(within(menu).getByRole('menuitem', { name: t.rename }));
  const input = await screen.findByLabelText(
    t.rename_label.replace('{title}', 'Flashcards')
  );
  expect(input.getAttribute('placeholder')).toBe(t.deck_new_name_placeholder);
  fireEvent.change(input, { target: { value: '  Biology  ' } });
  fireEvent.submit(input.closest('form') as HTMLFormElement);
  await waitFor(() => expect(server.instances[1]?.title).toBe('Biology'));
  expect(server.instances[1]?.metadata).toEqual({ cards: BIO_DECK });
  // Only the title is sent: no cards from the picker's cached list.
  expect(server.updates.at(-1)).toEqual({
    action: 'update',
    instanceId: B,
    activityKind: 'live-flashcards',
    title: 'Biology',
  });
  expect(roomFronts()).toEqual(['Heart', 'Lungs', 'Veins']);
});

it('duplicates the room deck with its live cards and opens the copy', async () => {
  server.instances = [instance(A, 'AI', null, true)];
  openRoom(true, AI_DECK);
  renderSwitcher(true);
  const menu = await openMenu('AI', 'AI');
  fireEvent.click(within(menu).getByRole('menuitem', { name: t.duplicate }));
  const copy = t.copy_title.replace('{title}', 'AI');
  await trigger(copy);
  expect(server.instances[1]).toMatchObject({
    title: copy,
    isActive: true,
    metadata: { cards: AI_DECK },
  });
  // The original keeps its cards, saved before the copy opened.
  expect(server.instances[0]?.metadata).toEqual({ cards: AI_DECK });
  await waitFor(() =>
    expect(roomFronts()).toEqual(['Heart', 'Lungs', 'Veins'])
  );
});

it('archives a deck after confirmation and keeps its cards', async () => {
  server.instances = [
    instance(A, 'AI', AI_DECK, true),
    instance(B, 'Flashcards', BIO_DECK, false),
  ];
  openRoom(true, AI_DECK);
  renderSwitcher(true);
  // The room's own deck cannot be archived.
  let menu = await openMenu('AI', 'AI');
  expect(
    within(menu)
      .getByRole('menuitem', { name: t.archive_current_disabled })
      .getAttribute('aria-disabled')
  ).toBe('true');
  fireEvent.keyDown(menu, { key: 'Escape' });
  cleanup();
  renderSwitcher(true);
  menu = await openMenu('Flashcards', 'AI');
  fireEvent.click(within(menu).getByRole('menuitem', { name: t.archive }));
  const dialog = await screen.findByRole('alertdialog');
  expect(dialog.textContent).toContain(
    t.archive_title.replace('{title}', 'Flashcards')
  );
  fireEvent.click(within(dialog).getByRole('button', { name: t.archive }));
  await waitFor(() =>
    expect(server.instances[1]?.metadata).toEqual({
      cards: BIO_DECK,
      archived: true,
    })
  );
  expect(server.updates.at(-1)).toMatchObject({
    metadataPatch: { archived: true },
  });
  expect(server.updates.at(-1)).not.toHaveProperty('metadata');
  fireEvent.click(await trigger('AI'));
  await waitFor(() => expect(listedTitles()).toEqual(['AI']));
  // The archived section lists it, and Restore returns it with its cards.
  expect(screen.getByText(t.archived_list_title)).toBeTruthy();
  fireEvent.click(
    screen.getByRole('button', {
      name: t.restore_label.replace('{title}', 'Flashcards'),
    })
  );
  await waitFor(() =>
    expect(server.instances[1]?.metadata).toEqual({ cards: BIO_DECK })
  );
  await waitFor(() => expect(listedTitles()).toEqual(['AI', 'Flashcards']));
});

it('reorders decks and remembers the order', async () => {
  server.instances = [
    instance(A, 'AI', AI_DECK, true),
    instance(B, 'Flashcards', BIO_DECK, false),
  ];
  openRoom(true, AI_DECK);
  renderSwitcher(true);
  const menu = await openMenu('Flashcards', 'AI');
  expect(
    within(menu)
      .getByRole('menuitem', { name: t.move_down })
      .getAttribute('aria-disabled')
  ).toBe('true');
  fireEvent.click(within(menu).getByRole('menuitem', { name: t.move_up }));
  await waitFor(() =>
    expect(server.instances.map(({ metadata }) => metadata.position)).toEqual([
      1, 0,
    ])
  );
  expect(server.instances[0]?.metadata.cards).toEqual(AI_DECK);
  // A fresh picker reads the saved order.
  cleanup();
  renderSwitcher(true);
  fireEvent.click(await trigger('AI'));
  await waitFor(() => expect(listedTitles()).toEqual(['Flashcards', 'AI']));
});

it('saves room progress on the deck it leaves and shows it per deck', async () => {
  server.instances = [
    instance(A, 'AI', AI_DECK, true),
    instance(B, 'Flashcards', BIO_DECK, false),
  ];
  openRoom(true, AI_DECK);
  const room = liveActivitiesRoom(MEETING_ID);
  const host = room.read().host;
  if (!host) throw new Error('host view missing');
  room.receive({
    type: 'activity.host',
    host: {
      ...host,
      flashcards: {
        ...host.flashcards,
        progress: [
          { participantId: 'p1', known: 3 },
          { participantId: 'p2', known: 0 },
        ],
      },
    },
  });
  renderSwitcher(true);
  fireEvent.click(await trigger('AI'));
  const live = t.deck_progress
    .replace('{people, plural, one {# person} other {# people}}', '2 people')
    .replace('{percent}', '50');
  await waitFor(() => expect(rowOf('AI').textContent).toContain(live));
  fireEvent.click(within(rowOf('Flashcards')).getAllByRole('button')[0]!);
  await trigger('Flashcards');
  // Only room totals are saved, never participant or guest ids.
  expect(server.instances[0]?.metadata.progress).toMatchObject({
    participants: 2,
    mastered: 1,
    known: 3,
    total: 3,
  });
  expect(JSON.stringify(server.instances)).not.toContain('p1');
  // The room's progress restarts on the new deck; AI keeps what it saved.
  fireEvent.click(await trigger('Flashcards'));
  await waitFor(() => expect(rowOf('AI').textContent).toContain(live));
});

const C = '00000000-0000-4000-8000-0000000000c3';

it('refuses a save from a stale view after another host switched first', async () => {
  server.instances = [
    instance(A, 'AI', null, true),
    instance(B, 'Flashcards', BIO_DECK, false),
    instance(C, 'Chemistry', null, false),
  ];
  openRoom(true, AI_DECK);
  renderSwitcher(true);
  fireEvent.click(await trigger('AI'));
  await screen.findByRole('list');
  // Another host switched the room to B; this view still shows A active.
  for (const item of server.instances) item.isActive = item.id === B;
  fireEvent.click(within(rowOf('Chemistry')).getAllByRole('button')[0]!);
  await waitFor(() =>
    expect(server.error).toHaveBeenCalledWith(t.instance_changed)
  );
  // Nothing was overwritten or switched, and the room kept its cards.
  expect(server.instances[0]?.metadata).toEqual({});
  expect(server.instances[1]?.metadata).toEqual({ cards: BIO_DECK });
  expect(server.updates.map(({ action }) => action)).toEqual(['update']);
  expect(server.instances.find((i) => i.isActive)?.id).toBe(B);
  expect(commands).toEqual([]);
});

it('switches the server back when the room refuses the new deck', async () => {
  server.instances = [
    instance(A, 'AI', null, true),
    instance(B, 'Flashcards', BIO_DECK, false),
  ];
  openRoom(true, AI_DECK);
  renderSwitcher(true);
  fireEvent.click(await trigger('AI'));
  await screen.findByRole('list');
  refuseCommands = true;
  fireEvent.click(within(rowOf('Flashcards')).getAllByRole('button')[0]!);
  await waitFor(() =>
    expect(server.error).toHaveBeenCalledWith(t.room_not_ready)
  );
  expect(
    server.updates.map(({ action, instanceId }) => [action, instanceId])
  ).toEqual([
    ['update', A],
    ['switch', B],
    ['switch', A],
  ]);
  expect(server.instances.find((i) => i.isActive)?.id).toBe(A);
  expect(roomFronts()).toEqual(['Heart', 'Lungs', 'Veins']);
  await trigger('AI');
});

it('archives a new deck the room refused and reports a failed switch back', async () => {
  server.instances = [instance(A, 'AI', null, true)];
  openRoom(true, AI_DECK);
  renderSwitcher(true);
  fireEvent.click(await trigger('AI'));
  await screen.findByRole('list');
  refuseCommands = true;
  server.failSwitchTo = A;
  fireEvent.change(screen.getByLabelText(t.deck_new_title), {
    target: { value: 'Chemistry' },
  });
  fireEvent.click(screen.getByRole('button', { name: t.deck_create }));
  await waitFor(() =>
    expect(server.error).toHaveBeenCalledWith(t.rollback_failed)
  );
  // The orphan deck is archived; the failed switch back is reported.
  expect(server.updates.map(({ action }) => action)).toEqual([
    'update',
    'create',
    'switch',
    'update',
  ]);
  expect(server.instances[1]).toMatchObject({
    title: 'Chemistry',
    metadata: { archived: true },
  });
  expect(roomFronts()).toEqual(['Heart', 'Lungs', 'Veins']);
});

it('clears saved progress the room no longer holds and refuses oversized decks', async () => {
  server.instances = [
    instance(A, 'AI', AI_DECK, true),
    instance(B, 'Flashcards', BIO_DECK, false),
  ];
  server.instances[0]!.metadata.progress = { participants: 1, known: 1 };
  openRoom(true, AI_DECK);
  renderSwitcher(true);
  await switchTo('AI', 'Flashcards');
  expect(server.instances[0]?.metadata).toEqual({ cards: AI_DECK });
  // A room deck over the 64 KB save limit stops the switch with a message.
  const big = 'ệ'.repeat(400);
  act(() =>
    broadcastDeck(
      Array.from({ length: 60 }, (_, index) => ({
        front: `${index}`,
        back: big,
      }))
    )
  );
  fireEvent.click(await trigger('Flashcards'));
  fireEvent.click(within(rowOf('AI')).getAllByRole('button')[0]!);
  await waitFor(() => expect(server.error).toHaveBeenCalledWith(t.too_large));
  expect(server.instances.find((i) => i.isActive)?.id).toBe(B);
});

it('refuses to switch while the room view is not loaded', async () => {
  server.instances = [
    instance(A, 'AI', AI_DECK, true),
    instance(B, 'Flashcards', BIO_DECK, false),
  ];
  openRoom(true, AI_DECK);
  renderSwitcher(true);
  fireEvent.click(await trigger('AI'));
  await screen.findByRole('list');
  // A reconnect leaves the last view on screen, marked stale.
  act(() => liveActivitiesRoom(MEETING_ID).suspend());
  fireEvent.click(within(rowOf('Flashcards')).getAllByRole('button')[0]!);
  await waitFor(() =>
    expect(server.error).toHaveBeenCalledWith(t.room_not_ready)
  );
  expect(server.updates).toEqual([]);
});

it('saves an empty deck when the room is really empty', async () => {
  server.instances = [
    instance(A, 'AI', null, true),
    instance(B, 'Flashcards', BIO_DECK, false),
  ];
  openRoom(true, []);
  renderSwitcher(true);
  await switchTo('AI', 'Flashcards');
  expect(server.instances[0]?.metadata).toEqual({ cards: [] });
  await waitFor(() => expect(roomFronts()).toEqual(['Cell']));
});
