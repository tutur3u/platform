// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { DialogContent, DialogTitle } from '@tuturuuu/ui/dialog';
import { SettingsDialogFocusContext } from '@tuturuuu/ui/hooks/use-settings-dialog-focus-return';
import { useSettingsDialogUrlState } from '@tuturuuu/ui/hooks/use-settings-dialog-url-state';
import { type ReactNode, useContext } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { MeetSettingsSurface } from './surface';

const seen = vi.hoisted(() => ({
  surface: undefined as MeetSettingsSurface | undefined,
}));
vi.mock('./meet-settings-dialog', () => ({
  MeetSettingsDialog: function StandIn({
    surface,
    defaultTab,
  }: {
    surface: MeetSettingsSurface;
    defaultTab?: string | null;
  }) {
    seen.surface = surface;
    const restoreFocus = useContext(SettingsDialogFocusContext);
    return (
      <DialogContent
        aria-describedby={undefined}
        onCloseAutoFocus={restoreFocus}
      >
        <DialogTitle>Settings</DialogTitle>
        <output>{defaultTab ?? 'default page'}</output>
      </DialogContent>
    );
  },
}));

import { MeetSettingsProvider, openMeetSettings } from './open-settings';
import { MeetSettingsMount } from './settings-mount';
import { copy, MEETING, Providers, stubBrowser } from './settings-test-kit';
import { WaitingSettings } from './waiting-settings';

beforeEach(() => {
  stubBrowser();
  seen.surface = undefined;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const account = { id: 'me' };
const meeting = { id: MEETING, host: true, eventRoom: true };

function Room({ children }: { children: ReactNode }) {
  return (
    <MeetSettingsProvider account={account} meeting={meeting}>
      {children}
    </MeetSettingsProvider>
  );
}
const show = (children: ReactNode, search?: string) =>
  render(
    <Providers search={search}>
      <Room>{children}</Room>
    </Providers>
  );
const closed = () =>
  waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
const escape = () =>
  fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });

it('opens from the waiting screen gear and returns focus to it', async () => {
  show(<WaitingSettings />);
  const gear = screen.getByRole('button', { name: copy.open });
  gear.focus();
  fireEvent.click(gear);
  expect(await screen.findByText('default page')).toBeTruthy();
  expect(seen.surface).toMatchObject({ place: 'waiting', account, meeting });
  escape();
  await closed();
  await waitFor(() => expect(document.activeElement).toBe(gear));
});

it('hands the preview’s devices to the settings', async () => {
  const setAudioDeviceId = vi.fn();
  show(
    <WaitingSettings
      preview={{
        audioDeviceId: 'mic-1',
        setAudioDeviceId,
        videoDeviceId: '',
        setVideoDeviceId: vi.fn(),
        outputDeviceId: '',
        setOutputDeviceId: vi.fn(),
      }}
    />
  );
  fireEvent.click(screen.getByRole('button', { name: copy.open }));
  await screen.findByRole('dialog');
  expect(seen.surface?.devices?.audio).toBe('mic-1');
  void seen.surface?.devices?.select('audio', 'mic-2');
  expect(setAudioDeviceId).toHaveBeenCalledExactlyOnceWith('mic-2');
});

it.each([
  ['?settingsTab=mira', 'mira'],
  ['?settingsDialog=open&settingsTab=permissions', 'permissions'],
  ['?settingsDialog=open', 'default page'],
])('opens on arrival from %s', async (search, page) => {
  show(<WaitingSettings />, search);
  expect(await screen.findByText(page)).toBeTruthy();
});

it('opens with Cmd or Ctrl and comma', async () => {
  show(<WaitingSettings />);
  fireEvent.keyDown(window, { key: ',', code: 'Comma', ctrlKey: true });
  expect(await screen.findByRole('dialog')).toBeTruthy();
});

it('answers a request from elsewhere and returns focus to the control it names', async () => {
  show(
    <>
      <button type="button">Menu</button>
      <MeetSettingsMount place="ended" />
    </>
  );
  const menu = screen.getByRole('button', { name: 'Menu' });
  act(() => openMeetSettings('notes', menu));
  expect(await screen.findByText('notes')).toBeTruthy();
  escape();
  await closed();
  await waitFor(() => expect(document.activeElement).toBe(menu));
});

it('adds what the ended page knows to what the room page knows', async () => {
  show(
    <MeetSettingsMount
      place="ended"
      meeting={{ id: MEETING, host: false, recordings: true }}
    />,
    '?settingsDialog=open'
  );
  await screen.findByRole('dialog');
  expect(seen.surface?.meeting).toEqual({
    id: MEETING,
    host: false,
    eventRoom: true,
    recordings: true,
  });
});

function UrlState() {
  return <p>{useSettingsDialogUrlState().open ? 'open' : 'shut'}</p>;
}

it('stays open from the waiting screen into the call, but not after the call', async () => {
  const stage = (place: 'waiting' | 'call' | 'ended') => (
    <Providers search="?settingsDialog=open&settingsTab=notes">
      <Room>
        {place === 'waiting' ? (
          <WaitingSettings key="waiting" />
        ) : (
          <MeetSettingsMount key={place} place={place} />
        )}
        <UrlState />
      </Room>
    </Providers>
  );
  const view = render(stage('waiting'));
  await screen.findByRole('dialog');
  view.rerender(stage('call'));
  await waitFor(() => expect(seen.surface?.place).toBe('call'));
  expect(screen.getByRole('dialog')).toBeTruthy();
  view.rerender(stage('ended'));
  await waitFor(() => expect(screen.getByText('shut')).toBeTruthy());
});

it('shows no gear where a page has no settings', () => {
  render(
    <Providers>
      <WaitingSettings />
    </Providers>
  );
  expect(screen.queryByRole('button')).toBeNull();
});
