// @vitest-environment happy-dom
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWorldsTranslator } from '../../i18n/messages.ts';
import type { RoomState } from '../../multiplayer/room-client.ts';
import {
  clickOn,
  inputPlaceholders,
  pressKey,
  renderForTest,
  settle,
  typeInto,
} from '../shell/render-for-test.tsx';
import {
  ExploreHallView,
  type ExploreHallViewProps,
} from './ExploreHallView.tsx';
import {
  checkMove,
  filterBooths,
  HALL_BOOTHS,
  keyDirection,
} from './explore-model.ts';

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  cleanup = undefined;
  vi.unstubAllGlobals();
});

function render(props: ExploreHallViewProps) {
  const view = renderForTest(<ExploreHallView {...props} />);
  cleanup = view.unmount;
  return view.container;
}

async function join(container: HTMLElement) {
  vi.stubGlobal('fetch', async () =>
    Response.json({ label: 'a***@example.test', binding: 'a'.repeat(43) })
  );
  clickOn(button(container, 'Check account'));
  await settle();
  clickOn(button(container, 'Join as a***@example.test'));
}

function fakeRoom() {
  let push: (state: RoomState) => void = () => {};
  const connection = { leave: vi.fn(), dispose: vi.fn(), move: vi.fn() };
  const connect = vi.fn((onState: (state: RoomState) => void) => {
    push = (state) => act(() => onState(state));
    onState({ status: 'joining' });
    return connection;
  });
  return { connect, connection, push: (state: RoomState) => push(state) };
}

const signInHref = (container: HTMLElement) =>
  container.querySelector('a[href^="/worlds/login"]')?.getAttribute('href');

const drawerBooth = (container: HTMLElement) =>
  container
    .querySelector('[data-testid="explore-booth-drawer"]')
    ?.getAttribute('data-booth-id') ?? undefined;

const joined = (x: number, z: number, peers = 0): RoomState => ({
  status: 'joined',
  self: { id: 'me', x, z },
  peers: Array.from({ length: peers }, (_, i) => ({
    id: `p${i}`,
    x: x + 1,
    z,
  })),
  leaseUntil: Math.floor(Date.now() / 1000) + 600,
});

const button = (container: HTMLElement, name: string) =>
  [...container.querySelectorAll('button')].find(
    (item) =>
      item.textContent === name || item.getAttribute('aria-label') === name
  );

describe('explore model', () => {
  const t = createWorldsTranslator('en');

  it('matches booths by number prefix and label', () => {
    expect(HALL_BOOTHS).toHaveLength(55);
    expect(filterBooths('23', t).map((booth) => booth.number)).toEqual([23]);
    expect(filterBooths('b2', t)).toHaveLength(11);
    expect(filterBooths('Booth 5', t).map((booth) => booth.number)).toEqual([
      5, 50, 51, 52, 53, 54, 55,
    ]);
    expect(filterBooths('stage', t)).toEqual([]);
  });

  it('blocks moves into booths and through walls', () => {
    expect(checkMove({ x: 21, z: 31.35 }, 0, -0.5).status).toBe('clear');
    expect(checkMove({ x: 2.4, z: 3.8 }, 0.5, 0)).toMatchObject({
      status: 'blocked',
      object: { id: 'b01' },
    });
    expect(checkMove({ x: 0.2, z: 10 }, -0.5, 0).status).toBe('wall');
    expect(keyDirection('W')).toEqual([0, -0.5]);
    expect(keyDirection('ArrowRight')).toEqual([0.5, 0]);
    expect(keyDirection('q')).toBeNull();
  });
});

describe('ExploreHallView', () => {
  it('draws every booth, the stage and the entrance', () => {
    const container = render({ locale: 'en' });
    expect(container.querySelectorAll('[data-booth-id]')).toHaveLength(55);
    expect(container.textContent).toContain('Stage');
    expect(container.textContent).toContain('Entrance');
  });

  it('localizes the booth search placeholder', () => {
    expect(inputPlaceholders(render({ locale: 'en' }))).toEqual([
      'Booth number, e.g. 23',
    ]);
    cleanup?.();
    expect(inputPlaceholders(render({ locale: 'vi' }))).toEqual([
      'Số gian, ví dụ 23',
    ]);
  });

  it('highlights matching booths and opens the detail panel', () => {
    const container = render({ locale: 'en' });
    const input = container.querySelector('input') as HTMLInputElement;
    typeInto(input, '23');
    expect(container.querySelectorAll('[data-match="true"]')).toHaveLength(1);
    expect(container.textContent).toContain('1 of 55 booths match');

    pressKey(input, 'Enter');
    const drawer = container.querySelector(
      '[data-testid="explore-booth-drawer"]'
    );
    expect(drawer?.getAttribute('data-booth-id')).toBe('b23');
    expect(document.activeElement?.id).toBe('explore-booth-title');

    clickOn(button(container, 'Booth 12'));
    expect(container.querySelector('#explore-booth-title')?.textContent).toBe(
      'Booth 12'
    );
    clickOn(button(container, 'Close'));
    expect(
      container.querySelector('[data-testid="explore-booth-drawer"]')
    ).toBeNull();
    expect(document.activeElement?.getAttribute('data-booth-id')).toBe('b12');
  });

  it('joins the room, moves with the keyboard and explains blocked moves', async () => {
    const room = fakeRoom();
    const container = render({ locale: 'en', connect: room.connect });
    expect(signInHref(container)).toBe(
      '/worlds/login?nextUrl=%2Fworlds%2Fexplore%3Flang%3Den&lang=en'
    );

    await join(container);
    expect(room.connect).toHaveBeenCalledOnce();
    expect(container.textContent).toContain('Joining room…');

    room.push(joined(21, 31.35, 2));
    expect(container.textContent).toContain('In room');
    expect(container.textContent).toContain('2 nearby');
    expect(container.querySelectorAll('[data-marker="peer"]')).toHaveLength(2);

    pressKey(document.body, 'w');
    expect(room.connection.move).toHaveBeenCalledWith(0, -0.5);

    room.push(joined(2.4, 3.8));
    clickOn(button(container, 'Move east'));
    expect(room.connection.move).toHaveBeenCalledOnce();
    expect(container.textContent).toContain('Blocked by Booth 1.');

    clickOn(button(container, 'Leave room'));
    expect(room.connection.leave).toHaveBeenCalledOnce();
  });

  it('offers recovery for unavailable and expired rooms', () => {
    const container = render({
      locale: 'vi',
      initialRoom: { status: 'unavailable' },
    });
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      'Không thể vào'
    );
    expect(button(container, 'Kiểm tra tài khoản')).toBeDefined();
    cleanup?.();

    const expired = render({
      locale: 'en',
      initialRoom: { status: 'expired' },
    });
    expect(expired.querySelector('[data-variant="warning"]')).not.toBeNull();
    expect(signInHref(expired)).toContain('/worlds/login?');
  });

  it.each([
    ['5', 'b05'],
    ['gian 2', 'b02'],
  ])('opens the booth numbered "%s" on Enter', (query, id) => {
    const onBoothChange = vi.fn();
    const container = render({ locale: 'en', onBoothChange });
    const input = container.querySelector('input') as HTMLInputElement;
    typeInto(input, query);
    pressKey(input, 'Enter');
    expect(drawerBooth(container)).toBe(id);
    expect(onBoothChange).toHaveBeenCalledExactlyOnceWith(Number(id.slice(1)));
    expect(signInHref(container)).toContain(
      encodeURIComponent(`booth=${Number(id.slice(1))}`)
    );

    clickOn(button(container, 'Close'));
    expect(onBoothChange).toHaveBeenLastCalledWith(null);
  });

  it('follows a new booth from the URL without leaving the room', async () => {
    const room = fakeRoom();
    const props = { locale: 'en', connect: room.connect } as const;
    const view = renderForTest(<ExploreHallView {...props} boothId="b01" />);
    cleanup = view.unmount;
    await join(view.container);
    room.push(joined(21, 31.35));

    view.rerender(<ExploreHallView {...props} boothId="b07" />);
    expect(drawerBooth(view.container)).toBe('b07');
    view.rerender(<ExploreHallView {...props} boothId={null} />);
    expect(drawerBooth(view.container)).toBeUndefined();
    expect(room.connection.dispose).not.toHaveBeenCalled();
    expect(view.container.textContent).toContain('In room');
  });
});
