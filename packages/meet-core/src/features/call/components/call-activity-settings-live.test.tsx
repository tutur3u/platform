// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import type { MeetRoomController } from '../lib/room-controller';
import {
  CallActivitySettings,
  roomActivitySettings,
} from './call-activity-settings';

const label = messages.meet.call.activities_settings.personal;

afterEach(cleanup);

const controller = (
  settingsFeatures: string[],
  personalActivities?: boolean
) => {
  const updateSettings = vi.fn(() => Promise.resolve());
  const room = {
    state: {
      settings: { shareNotes: false, personalActivities },
      settingsFeatures,
    },
    updateSettings,
  } as unknown as MeetRoomController;
  return { room, updateSettings };
};

function renderSettings(room: MeetRoomController) {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <CallActivitySettings {...roomActivitySettings(room)} />
    </NextIntlClientProvider>
  );
}

it('offers Just for me only where the room has live activities', () => {
  renderSettings(controller([]).room);
  expect(screen.queryByRole('switch', { name: label })).toBeNull();
});

it('writes personalActivities and reads it back', () => {
  const { room, updateSettings } = controller(['liveActivities']);
  renderSettings(room);
  const toggle = screen.getByRole('switch', { name: label });
  expect(toggle.getAttribute('aria-checked')).toBe('true');
  fireEvent.click(toggle);
  expect(updateSettings).toHaveBeenCalledWith({ personalActivities: false });
  cleanup();
  renderSettings(controller(['liveActivities'], false).room);
  expect(
    screen.getByRole('switch', { name: label }).getAttribute('aria-checked')
  ).toBe('false');
});
