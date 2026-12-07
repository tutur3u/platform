// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ScenarioRoomProvider } from '../scenario-room/scenario-room-context';

const runtime = vi.hoisted(() => ({ app: 'meet' as 'meet' | 'parley' }));
vi.mock('@tuturuuu/meet-core/runtime', () => ({
  get MEETING_APP() {
    return runtime.app;
  },
}));

import { MiraAvatar } from './mira-profile';

const getUserMedia = vi.fn();
beforeEach(() => {
  runtime.app = 'meet';
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia },
  });
});
afterEach(() => {
  cleanup();
  getUserMedia.mockReset();
});

const liveAvatar = (container: HTMLElement) =>
  container.querySelector('svg[aria-hidden="true"]:not([data-testid])');

it('INV-23: an ordinary Meet room renders the Mira mark', () => {
  const { container } = render(
    <ScenarioRoomProvider>
      <MiraAvatar size={40} />
    </ScenarioRoomProvider>
  );
  expect(screen.getByTestId('mira-mark')).toBeTruthy();
  expect(liveAvatar(container)).toBeNull();
});

it.each([
  [
    'a dedicated scenario room',
    { scenarioRoom: true, scenarioSessionMode: 'dedicated' as const },
  ],
  ['a locked activity snapshot', { scenarioSessionMode: 'activity' as const }],
])('INV-23: %s renders the playback-only live avatar', (_label, props) => {
  const { container } = render(
    <ScenarioRoomProvider {...props}>
      <MiraAvatar size={40} />
    </ScenarioRoomProvider>
  );
  expect(screen.queryByTestId('mira-mark')).toBeNull();
  expect(liveAvatar(container)).toBeTruthy();
  // The avatar follows Mira's playback level only: no camera or microphone.
  expect(getUserMedia).not.toHaveBeenCalled();
});

it('INV-23: Parley renders the live avatar outside a scenario provider', () => {
  runtime.app = 'parley';
  const { container } = render(<MiraAvatar />);
  expect(screen.queryByTestId('mira-mark')).toBeNull();
  expect(liveAvatar(container)).toBeTruthy();
  expect(getUserMedia).not.toHaveBeenCalled();
});
