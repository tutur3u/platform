// @vitest-environment jsdom
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { liveActivitiesRoom } from '../tools/live-activities/activities-store';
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
  roomControl.refuseCommands = true;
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

it('refuses to archive the deck another host just put on show', async () => {
  server.instances = [
    instance(A, 'AI', AI_DECK, true),
    instance(B, 'Flashcards', BIO_DECK, false),
  ];
  openRoom(true, AI_DECK);
  renderSwitcher(true);
  const menu = await openMenu('Flashcards', 'AI');
  // Another host switched the room to B; this picker still shows A.
  for (const item of server.instances) item.isActive = item.id === B;
  fireEvent.click(within(menu).getByRole('menuitem', { name: t.archive }));
  const dialog = await screen.findByRole('alertdialog');
  fireEvent.click(within(dialog).getByRole('button', { name: t.archive }));
  await waitFor(() =>
    expect(server.error).toHaveBeenCalledWith(t.instance_changed)
  );
  expect(server.instances[1]?.metadata).toEqual({ cards: BIO_DECK });
});

const createRefused = async (failSwitchBack: boolean) => {
  server.instances = [instance(A, 'AI', null, true)];
  openRoom(true, AI_DECK);
  renderSwitcher(true);
  fireEvent.click(await trigger('AI'));
  await screen.findByRole('list');
  roomControl.refuseCommands = true;
  if (failSwitchBack) server.failSwitchTo = A;
  fireEvent.change(screen.getByLabelText(t.deck_new_title), {
    target: { value: 'Chemistry' },
  });
  fireEvent.click(screen.getByRole('button', { name: t.deck_create }));
};

it('archives a new deck the room refused once the server is back on the old one', async () => {
  await createRefused(false);
  await waitFor(() =>
    expect(server.error).toHaveBeenCalledWith(t.room_not_ready)
  );
  expect(server.updates.map(({ action }) => action)).toEqual([
    'update',
    'create',
    'switch',
    'update',
  ]);
  expect(server.instances.find((i) => i.isActive)?.id).toBe(A);
  expect(server.instances[1]).toMatchObject({
    title: 'Chemistry',
    metadata: { archived: true },
  });
  expect(roomFronts()).toEqual(['Heart', 'Lungs', 'Veins']);
});

it('reports a failed archive of the refused deck after the switch back', async () => {
  server.failArchive = true;
  await createRefused(false);
  await waitFor(() =>
    expect(server.error).toHaveBeenCalledWith(t.action_failed)
  );
  await waitFor(() =>
    expect(server.error).toHaveBeenCalledWith(t.room_not_ready)
  );
  expect(server.instances.find((i) => i.isActive)?.id).toBe(A);
  expect(server.instances[1]?.metadata).not.toMatchObject({ archived: true });
});

it('reports a failed switch back and leaves the new deck unarchived', async () => {
  await createRefused(true);
  await waitFor(() =>
    expect(server.error).toHaveBeenCalledWith(t.rollback_failed)
  );
  // Still active on the server, so it is not archived.
  expect(server.updates.map(({ action }) => action)).toEqual([
    'update',
    'create',
    'switch',
  ]);
  expect(server.instances[1]).toMatchObject({
    title: 'Chemistry',
    metadata: {},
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
