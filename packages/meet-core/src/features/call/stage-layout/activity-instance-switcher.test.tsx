// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { liveActivitiesRoom } from '../tools/live-activities/activities-store';
import vietnamese from '../../../../../../apps/meet/messages/vi.json';
import {
  A,
  AI_DECK,
  B,
  BIO_DECK,
  broadcastDeck,
  commands,
  instance,
  listedTitles,
  MEETING_ID,
  openMenu,
  openRoom,
  renderSwitcher,
  roomControl,
  roomFronts,
  rowOf,
  server,
  switchTo,
  t,
  trigger,
  setupSwitcherHarness,
} from './activity-instance-switcher.harness';
import { internalApiMock } from './activity-instance-switcher.server-mock';

vi.mock('@tuturuuu/internal-api/meet-call', async () => {
  const { internalApiMock } =
    await import('./activity-instance-switcher.server-mock');
  return internalApiMock;
});
vi.mock('@tuturuuu/ui/sonner', async () => {
  const { sonnerMock } =
    await import('./activity-instance-switcher.server-mock');
  return sonnerMock;
});

setupSwitcherHarness();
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

it('uses the activity metadata merge rules in the server mock', async () => {
  const deck = instance(A, 'Flashcards', BIO_DECK, true);
  deck.metadata = { ...deck.metadata, position: 3, progress: { known: 1 } };
  server.instances = [deck];

  const result = await internalApiMock.updateMeetActivityInstances(MEETING_ID, {
    action: 'update',
    instanceId: A,
    metadataPatch: { position: 0, progress: null, constructor: 'reserved' },
  });

  expect(result.instance.metadata).toEqual({ cards: BIO_DECK, position: 0 });
  expect(Object.hasOwn(result.instance.metadata, 'constructor')).toBe(false);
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
