// @vitest-environment jsdom
import type { MeetRealtimePresence } from '@tuturuuu/realtime/meet';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ComponentProps } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import { ParticipantsPanel } from './participants-panel';

afterEach(cleanup);

const copy = messages.meet.call;
const people = copy.people_panel;

const person = (userId: string, displayName: string) =>
  ({
    userId,
    displayName,
    role: 'speaker',
    joinedAt: '',
    lastSeenAt: '',
    media: { audioEnabled: true, videoEnabled: false, screenEnabled: false },
  }) as MeetRealtimePresence;

type Props = ComponentProps<typeof ParticipantsPanel>;

const base: Props = {
  approved: [],
  canManage: true,
  isHost: true,
  onDecideAdmission: vi.fn(),
  onForget: vi.fn(),
  onMute: vi.fn(),
  onRemove: vi.fn(),
  participants: [person('host', 'Thanh'), person('minh', 'Minh')],
  raisedHandUserIds: [],
  selfUserId: 'host',
  waiting: [],
};

/** Renders the panel and returns a function that applies a room update. */
function renderPanel(patch: Partial<Props>) {
  const view = (next: Partial<Props>) => (
    <NextIntlClientProvider locale="en" messages={messages}>
      <ParticipantsPanel {...base} {...next} />
    </NextIntlClientProvider>
  );
  const { rerender } = render(view(patch));
  return (update: Partial<Props>) => rerender(view({ ...patch, ...update }));
}

const chip = (key: 'all' | 'trusted') =>
  screen.getByRole('radio', {
    name: new RegExp(`^${people[`filter_${key}`]}`),
  });
const forget = (name: string) =>
  screen.getByRole('button', { name: `${copy.forget_approval}: ${name}` });

const phuong = { userId: 'phuong', displayName: 'Phương' };
const vy = { userId: 'vy', displayName: 'Vy' };

it('moves focus to the next away row once the room confirms one is gone, then to the filter', () => {
  const update = renderPanel({ approved: [phuong, vy] });
  fireEvent.click(chip('trusted'));
  forget('Phương').focus();
  fireEvent.click(forget('Phương'));
  expect(base.onForget).toHaveBeenCalledWith('phuong');
  // Nothing moves until the room confirms: a refused change keeps the row.
  expect(document.activeElement).toBe(forget('Phương'));
  update({ approved: [vy] });
  expect(document.activeElement).toBe(forget('Vy'));
  fireEvent.click(forget('Vy'));
  update({ approved: [] });
  // No row is left in the Trusted view, so the selected filter takes focus.
  expect(document.activeElement).toBe(chip('trusted'));
});

it('keeps focus in the Trusted view after stopping trust from in-call actions', async () => {
  const update = renderPanel({
    approved: [{ userId: 'minh', displayName: 'Minh' }, phuong],
  });
  fireEvent.click(chip('trusted'));
  const trigger = screen.getByRole('button', {
    name: 'Actions for Minh',
    hidden: true,
  });
  fireEvent.keyDown(trigger, { key: 'Enter' });
  fireEvent.click(
    await screen.findByRole('menuitem', { name: copy.forget_approval })
  );
  expect(base.onForget).toHaveBeenCalledWith('minh');
  // The menu closes and hands focus back to the row's actions button.
  await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(trigger));
  update({ approved: [phuong] });
  expect(screen.queryByText('Minh')).toBeNull();
  expect(document.activeElement).toBe(forget('Phương'));
});

it('keeps focus in the roster when the room confirms a removal while the actions menu is open', async () => {
  const update = renderPanel({
    approved: [{ userId: 'minh', displayName: 'Minh' }, phuong],
  });
  fireEvent.click(chip('trusted'));
  const trigger = screen.getByRole('button', {
    name: 'Actions for Minh',
    hidden: true,
  });
  trigger.focus();
  fireEvent.keyDown(trigger, { key: 'Enter' });
  const item = await screen.findByRole('menuitem', {
    name: copy.forget_approval,
  });
  item.focus();
  expect(document.activeElement).toBe(item);
  // The confirmation lands before the menu hands focus back to its trigger.
  update({ approved: [phuong] });
  expect(screen.queryByRole('menu')).toBeNull();
  expect(document.activeElement).toBe(forget('Phương'));
});

it('moves from search to the first away row when only away trusted people match', () => {
  renderPanel({
    approved: [phuong, vy, { userId: 'bao', displayName: 'Bảo' }],
  });
  const search = screen.getByRole('searchbox');
  fireEvent.change(search, { target: { value: 'Phương' } });
  expect(screen.queryByText('Minh')).toBeNull();
  fireEvent.keyDown(search, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(forget('Phương'));
});

it('leaves focus that moved out of the roster where it is', () => {
  const update = renderPanel({});
  const outside = document.createElement('button');
  document.body.append(outside);
  const minh = screen
    .getByText('Minh')
    .closest<HTMLElement>('[data-roving-row]');
  minh?.focus();
  outside.focus();
  update({ participants: [person('host', 'Thanh')] });
  expect(document.activeElement).toBe(outside);
  outside.remove();
});
