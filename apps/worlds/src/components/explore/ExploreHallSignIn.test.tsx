// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RoomState } from '../../multiplayer/room-client.ts';
import {
  buttonNamed,
  clickOn,
  renderForTest,
  settle,
} from '../shell/render-for-test.tsx';
import { ExploreHallView } from './ExploreHallView.tsx';
import { hallSignIn } from './explore-sign-in.ts';

const HALL_LOGIN =
  '/worlds/login?nextUrl=%2Fworlds%2Fexplore%3Flang%3Den&lang=en';
const joined: RoomState = {
  status: 'joined',
  self: { id: 'me', x: 21, z: 31 },
  peers: [],
  leaseUntil: 4_000_000_000,
};

let cleanup: (() => void) | undefined;
beforeEach(() => sessionStorage.clear());
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

function hall({ over = true, returning = false } = {}) {
  let show: (state: RoomState) => void = () => {};
  const connect = vi.fn((onState: (state: RoomState) => void) => {
    show = onState;
    onState({ status: 'joining' });
    return {
      leave: () => onState({ status: 'idle' }),
      dispose: vi.fn(),
      move: vi.fn(),
    };
  });
  const signIn = {
    isOver: vi.fn(async () => over),
    start: vi.fn(),
    takeReturn: vi.fn(() => returning),
  };
  const view = renderForTest(
    <ExploreHallView locale="en" connect={connect} signIn={signIn} />
  );
  cleanup = view.unmount;
  return {
    connect,
    signIn,
    unmount: view.unmount,
    push: (state: RoomState) => act(() => show(state)),
    click: (name: string) => clickOn(buttonNamed(view.container, name)),
    status: () =>
      view.container
        .querySelector('[data-room-status]')
        ?.getAttribute('data-room-status'),
  };
}

describe('the way back into the hall', () => {
  it('goes through sign-in once when only the sign-in is over', async () => {
    const view = hall();
    view.click('Join room');
    view.push({ status: 'unavailable' });
    expect(view.status()).toBe('joining');
    await settle();
    expect(view.signIn.start.mock.calls).toEqual([[HALL_LOGIN]]);
    expect(view.status()).toBe('joining');
  });

  it('stays and says so when the join failed for another reason', async () => {
    const view = hall({ over: false });
    view.click('Join room');
    view.push({ status: 'unavailable' });
    await settle();
    expect(view.signIn.start).not.toHaveBeenCalled();
    expect(view.status()).toBe('unavailable');
  });

  it('joins by itself after the return and never starts a second sign-in', async () => {
    const view = hall({ returning: true });
    expect(view.connect).toHaveBeenCalledOnce();
    view.push({ status: 'unavailable' });
    await settle();
    expect(view.signIn.isOver).not.toHaveBeenCalled();
    expect(view.signIn.start).not.toHaveBeenCalled();
    expect(view.connect).toHaveBeenCalledOnce();
    expect(view.status()).toBe('unavailable');
  });

  it('does not join by itself without a return', () => {
    const view = hall();
    expect(view.connect).not.toHaveBeenCalled();
    expect(view.status()).toBe('idle');
  });

  it('does not sign in when a joined room drops', async () => {
    const view = hall();
    view.click('Join room');
    view.push(joined);
    view.push({ status: 'unavailable' });
    await settle();
    expect(view.signIn.isOver).not.toHaveBeenCalled();
    expect(view.status()).toBe('unavailable');
  });

  it.each(['leaves the room', 'leaves the page'])(
    'does not sign in when the person %s meanwhile',
    async (how) => {
      const view = hall();
      view.click('Join room');
      view.push({ status: 'unavailable' });
      if (how === 'leaves the room') view.click('Leave room');
      else {
        view.unmount();
        cleanup = undefined;
      }
      await settle();
      expect(view.signIn.isOver).toHaveBeenCalledOnce();
      expect(view.signIn.start).not.toHaveBeenCalled();
    }
  );

  it.each([
    '?nextUrl=https%3A%2F%2Fevil.test',
    '?nextUrl=%2F%2Fevil.test&returnUrl=https%3A%2F%2Fevil.test',
    '?join=1&next=%2Flogin#https://evil.test',
  ])('ignores an address in the link: %s', async (query) => {
    window.history.replaceState(null, '', `/worlds/explore${query}`);
    const view = hall();
    expect(view.connect).not.toHaveBeenCalled();
    view.click('Join room');
    view.push({ status: 'unavailable' });
    await settle();
    expect(view.signIn.start.mock.calls).toEqual([[HALL_LOGIN]]);
  });
});

describe('the note about the return', () => {
  const start = () => {
    const assign = vi
      .spyOn(window.location, 'assign')
      .mockImplementation(() => {});
    hallSignIn.start(HALL_LOGIN);
    const target = String(assign.mock.calls[0]?.[0]);
    expect(target.startsWith(HALL_LOGIN + '&join=')).toBe(true);
    return new URL(target, 'https://tuturuuu.com').searchParams.get('join');
  };

  const complete = (join: string | null, cookie = join) => {
    vi.spyOn(document, 'cookie', 'get').mockReturnValue(
      '__Secure-worlds_join=' + cookie
    );
    window.history.replaceState(null, '', '/worlds/explore#join=' + join);
  };

  it('counts once', () => {
    expect(hallSignIn.takeReturn()).toBe(false);
    complete(start());
    expect(hallSignIn.takeReturn()).toBe(true);
    expect(window.location.hash).toBe('');
    expect(hallSignIn.takeReturn()).toBe(false);
  });

  it('discards a cancelled sign-in and a return after an account change', () => {
    const cancelled = start();
    expect(hallSignIn.takeReturn()).toBe(false);
    complete(cancelled);
    expect(hallSignIn.takeReturn()).toBe(false);
    complete(start(), 'different');
    expect(hallSignIn.takeReturn()).toBe(false);
  });

  it('is void after ten minutes', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    complete(start());
    vi.setSystemTime(Date.now() + 10 * 60 * 1000);
    expect(hallSignIn.takeReturn()).toBe(false);
  });
});

describe('asking whether the sign-in is over', () => {
  it.each([
    [401, true],
    [204, false],
    [403, false],
    [503, false],
  ])('reads %i as %s', async (status, over) => {
    const fetch = vi.fn(async () => new Response(null, { status }));
    vi.stubGlobal('fetch', fetch);
    expect(await hallSignIn.isOver()).toBe(over);
    expect(fetch).toHaveBeenCalledWith(
      '/worlds/api/session',
      expect.objectContaining({ cache: 'no-store' })
    );
  });

  it('does not take a lost answer for an ended sign-in', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    expect(await hallSignIn.isOver()).toBe(false);
  });
});
