// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  within,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import { useCallMediaActions } from '../hooks/call-media-actions';
import { useScreenSharing } from '../hooks/use-screen-sharing';
import { INITIAL_CALL_STATE } from '../lib/call-state';
import type { MeetRoomController } from '../lib/room-controller';
import { PENDING_AUDIO_MS } from './screen-audio-status';
import { ScreenShareControls } from './screen-share-controls';

vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { dismiss: vi.fn(), error: vi.fn() },
}));
const words = messages.meet.call;

class Track extends EventTarget {
  contentHint = '';
  enabled = true;
  muted = false;
  readyState = 'live';
  constructor(readonly kind: string) {
    super();
  }
  getSettings = () => ({ displaySurface: 'monitor' });
}
class Stream {
  constructor(private readonly tracks: Track[] = []) {}
  getTracks = () => this.tracks;
  getAudioTracks = () => this.tracks.filter(({ kind }) => kind === 'audio');
  getVideoTracks = () => this.tracks.filter(({ kind }) => kind === 'video');
}

/** The browser's floating window: another document that the page fills. */
function browserWindow() {
  const frame = document.body.appendChild(document.createElement('iframe'));
  const page = frame.contentDocument as Document;
  return Object.assign(new EventTarget(), {
    document: page,
    innerHeight: 560,
    outerHeight: 590,
    outerWidth: 256,
    resizeTo: vi.fn(),
    close: vi.fn(function (this: EventTarget) {
      this.dispatchEvent(new Event('pagehide'));
    }),
  });
}
let opened: ReturnType<typeof browserWindow>;
const requestWindow = vi.fn();

beforeEach(() => {
  opened = browserWindow();
  requestWindow.mockImplementation(async () => opened);
  vi.stubGlobal('MediaStream', Stream);
  vi.stubGlobal('documentPictureInPicture', { window: null, requestWindow });
});
afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const media = { audioEnabled: true, screenEnabled: false, videoEnabled: false };
const person = (userId: string, displayName: string, camera: boolean) => ({
  userId,
  displayName,
  media: { ...media, videoEnabled: camera },
});

function call(withSound = true, soundOn = true) {
  const picture = new Track('video');
  const sound = new Track('audio');
  sound.enabled = soundOn;
  const stream = new Stream(withSound ? [picture, sound] : [picture]);
  const room = {
    localStream: null,
    media,
    muteMicrophone: vi.fn(async () => {}),
    remoteMedia: { minh: { video: new Track('video') } },
    screenStream: null,
    state: {
      ...INITIAL_CALL_STATE,
      participants: {
        minh: person('minh', 'Minh', true),
        lan: person('lan', 'Lan', false),
      },
      selfUserId: 'self',
    },
    switchScreenShare: vi.fn(async () => {}),
    toggleScreenShare: vi.fn(async () => {}),
  };
  let share!: ReturnType<typeof useScreenSharing>;
  function Call({ shares, left = false }: { shares: boolean; left?: boolean }) {
    const now = {
      ...room,
      media: { ...media, screenEnabled: shares },
      screenStream: shares ? stream : null,
    } as unknown as MeetRoomController;
    const actions = useCallMediaActions('test', { current: false });
    const audio = { microphonePaused: false, useOwnMicrophone: async () => {} };
    share = useScreenSharing(now, audio, actions, left);
    return <ScreenShareControls {...share.controls} />;
  }
  const show = (shares: boolean, left?: boolean) => (
    <NextIntlClientProvider locale="en" messages={messages}>
      <Call left={left} shares={shares} />
    </NextIntlClientProvider>
  );
  const view = render(show(true));
  return {
    ...{ picture, room, sound, view },
    open: () => act(() => share.controls.shareWindow.open()),
    /** The press on the share button of the dock. */
    start: async () => {
      await act(async () =>
        share.dock.runMediaAction(room.toggleScreenShare, 'screen', false)
      );
      await act(async () => share.dock.onShareStart());
    },
    set: (shares: boolean, left?: boolean) =>
      act(async () => view.rerender(show(shares, left))),
  };
}
const inWindow = () => within(opened.document.body);

it('changes the sound and the picture while sharing', () => {
  const { picture, sound, view } = call();
  fireEvent.click(view.getByRole('button', { name: words.share_sound_off }));
  expect(sound.enabled).toBe(false);
  fireEvent.click(view.getByRole('button', { name: words.share_sound_on }));
  expect(sound.enabled).toBe(true);
  const optimize = view.getByRole('button', {
    name: words.share_optimize_hint,
  });
  fireEvent.click(optimize);
  expect(picture.contentHint).toBe('motion');
  expect(optimize.getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(optimize);
  expect(picture.contentHint).toBe('detail');
});

it('shows that the sound of a new choice is still muted, and turns it on', () => {
  const { sound, view } = call(true, false);
  fireEvent.click(view.getByRole('button', { name: words.share_sound_on }));
  expect(sound.enabled).toBe(true);
  expect(
    view.getByRole('button', { name: words.share_sound_off })
  ).toBeTruthy();
});

it('offers a new choice where the share has no sound', async () => {
  const { room, view } = call(false);
  const add = view.getByRole('button', {
    name: new RegExp(`^${words.share_sound_add}`),
  });
  await act(async () => fireEvent.click(add));
  expect(room.switchScreenShare).toHaveBeenCalledOnce();
});

it('shows who has a camera on, and its buttons, in the floating window', async () => {
  const { open, room } = call();
  await open();
  const view = inWindow();
  expect(view.getByText('Minh')).toBeTruthy();
  expect(view.queryByText('Lan')).toBeNull();
  await act(async () => fireEvent.click(view.getByTitle(words.mute)));
  expect(room.muteMicrophone).toHaveBeenCalledOnce();
  const less = view.getByTitle(words.share_window_less);
  fireEvent.click(less);
  fireEvent.click(less);
  expect(opened.resizeTo).toHaveBeenLastCalledWith(256, 104 + 30);
  expect(view.queryByText('Minh')).toBeNull();
  await act(async () => fireEvent.click(view.getByText(words.stop_sharing)));
  expect(room.toggleScreenShare).toHaveBeenCalledOnce();
});

it('closes the floating window with the share and with the call', async () => {
  const { open, set } = call();
  await open();
  await set(false);
  expect(opened.close).toHaveBeenCalled();
  opened = browserWindow();
  await set(true);
  await open();
  await set(true, true);
  expect(opened.close).toHaveBeenCalled();
});

/** An action that waits until the returned function is called. */
function waiting(action: ReturnType<typeof vi.fn<() => Promise<void>>>) {
  let done!: () => void;
  action.mockReturnValueOnce(
    new Promise((resolve) => {
      done = resolve;
    })
  );
  return () => act(async () => done());
}

it('closes the floating window while a stop still waits for the server', async () => {
  const { open, room, set, view } = call();
  await open();
  const answer = waiting(room.toggleScreenShare);
  await act(async () =>
    fireEvent.click(view.getByRole('button', { name: words.stop_sharing }))
  );
  await set(false);
  expect(opened.close).toHaveBeenCalled();
  await answer();
});

it('keeps the floating window while the first picker is open', async () => {
  const { room, set, start } = call();
  await set(false);
  const close = waiting(room.toggleScreenShare);
  await start();
  expect(inWindow().getByText(words.share_choosing)).toBeTruthy();
  expect(opened.close).not.toHaveBeenCalled();
  await close();
  expect(opened.close).toHaveBeenCalled();
});

it('closes the floating window with a share that ends while it is being sent', async () => {
  const { room, set, start } = call();
  await set(false);
  const answer = waiting(room.toggleScreenShare);
  await start();
  await set(true);
  expect(opened.close).not.toHaveBeenCalled();
  await set(false);
  expect(opened.close).toHaveBeenCalled();
  await answer();
});

it('leaves no window behind when the picker was closed first', async () => {
  const { open, set } = call();
  let answer!: () => void;
  requestWindow.mockReturnValueOnce(
    new Promise((resolve) => {
      answer = () => resolve(opened);
    })
  );
  const opening = open();
  await set(false);
  answer();
  await opening;
  expect(opened.close).toHaveBeenCalled();
  expect(opened.document.body.childElementCount).toBe(0);
});

it('opens the window again after the person closed it', async () => {
  const { open, view } = call();
  const again = () =>
    view.queryByRole('button', { name: words.share_window_open });
  await open();
  expect(again()).toBeNull();
  act(() => opened.close());
  const button = again();
  expect(button).toBeTruthy();
  opened = browserWindow();
  await act(async () => void (button && fireEvent.click(button)));
  expect(requestWindow).toHaveBeenCalledTimes(2);
});

it('leaves the controls to the desktop app', async () => {
  vi.stubGlobal('tuturuuuDesktop', {});
  const { open, view } = call();
  await open();
  expect(requestWindow).not.toHaveBeenCalled();
  expect(view.queryByRole('toolbar')).toBeNull();
});

it('says so when the sound of a share never starts', () => {
  vi.useFakeTimers();
  const { sound, view } = call();
  sound.muted = true;
  act(() => void sound.dispatchEvent(new Event('mute')));
  const mute = () =>
    view.queryByRole('button', { name: words.share_sound_off });
  expect(mute()).toBeTruthy();
  act(() => void vi.advanceTimersByTime(PENDING_AUDIO_MS));
  expect(mute()).toBeNull();
  expect(
    view.getByRole('button', {
      name: `${words.share_sound_add}. ${words.screen_audio_reason_system_audio_off}`,
    })
  ).toBeTruthy();
});

it('closes the window with a share that stops while the picker is open', async () => {
  const { open, room, set, view } = call();
  await open();
  let close!: () => void;
  room.switchScreenShare.mockReturnValueOnce(
    new Promise((resolve) => {
      close = resolve;
    })
  );
  await act(async () =>
    fireEvent.click(view.getByRole('button', { name: words.share_switch_hint }))
  );
  expect(opened.close).not.toHaveBeenCalled();
  await set(false);
  expect(opened.close).toHaveBeenCalled();
  await act(async () => close());
});

it('leaves no empty window when the call page goes', async () => {
  const { open, view } = call();
  await open();
  view.unmount();
  expect(opened.close).toHaveBeenCalled();
});
