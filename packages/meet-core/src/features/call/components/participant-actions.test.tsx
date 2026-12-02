// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { MeetRealtimePresence } from '@tuturuuu/realtime/meet';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import { ParticipantActions } from './participant-actions';

afterEach(cleanup);

it('groups member actions and requires explicit confirmation before removing someone', () => {
  const onRemove = vi.fn();
  const person = {
    userId: 'attendee',
    displayName: 'Dan',
    role: 'speaker',
    media: { audioEnabled: true, videoEnabled: false, screenEnabled: false },
  } as MeetRealtimePresence;
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <ParticipantActions
        person={person}
        onRemove={onRemove}
        onMute={vi.fn()}
      />
    </NextIntlClientProvider>
  );
  const trigger = screen.getByRole('button', { name: 'Actions for Dan' });
  const remove = messages.meet.call.remove_participant;
  fireEvent.keyDown(trigger, { key: 'Enter' });
  fireEvent.click(screen.getByRole('menuitem', { name: remove }));
  expect(screen.getByRole('alertdialog')).toBeTruthy();
  expect(onRemove).not.toHaveBeenCalled();
  fireEvent.click(
    screen.getByRole('button', { name: messages.meet.call.cancel })
  );
  expect(onRemove).not.toHaveBeenCalled();
  fireEvent.keyDown(trigger, { key: 'Enter' });
  fireEvent.click(screen.getByRole('menuitem', { name: remove }));
  fireEvent.click(screen.getByRole('button', { name: remove }));
  expect(onRemove).toHaveBeenCalledWith('attendee');
});

it('leads each media allowance with an icon in the same column as the other items', () => {
  const person = {
    userId: 'attendee',
    displayName: 'Dan',
    role: 'speaker',
    media: { audioEnabled: true, videoEnabled: false, screenEnabled: false },
  } as MeetRealtimePresence;
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <ParticipantActions
        person={person}
        onRemove={vi.fn()}
        onMute={vi.fn()}
        onMediaOverride={vi.fn()}
      />
    </NextIntlClientProvider>
  );
  fireEvent.keyDown(screen.getByRole('button', { name: 'Actions for Dan' }), {
    key: 'Enter',
  });
  const allowances = screen.getAllByRole('menuitemcheckbox');
  expect(allowances.map((item) => item.textContent)).toEqual([
    'Allow microphone',
    'Allow camera',
    'Allow screen sharing',
  ]);
  for (const item of allowances) {
    // The leading icon sits where plain items keep theirs; the check moves right.
    const icon = item.querySelector(':scope > svg');
    expect(icon).not.toBeNull();
    expect(item.firstElementChild?.nextElementSibling).toBe(icon);
    expect(item.getAttribute('data-indicator')).toBe('end');
    expect(item.firstElementChild?.className).toContain('right-2');
  }
  const mute = screen.getByRole('menuitem', { name: /Mute Dan/ });
  expect(mute.querySelector(':scope > svg')).not.toBeNull();
});
