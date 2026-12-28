// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWorldsTranslator, WORLDS_LOCALES } from '../../i18n/messages.ts';
import type { RoomState } from '../../multiplayer/room-client.ts';
import {
  buttonNamed,
  clickOn,
  descriptionOf,
  renderForTest,
  settle,
} from '../shell/render-for-test.tsx';
import { ExploreHallMap } from './ExploreHallMap.tsx';
import { ExploreMultiplayerHud } from './ExploreMultiplayerHud.tsx';

const joined: RoomState = {
  status: 'joined',
  self: { id: 'me', x: 21, z: 31 },
  peers: [{ id: 'p1', x: 20, z: 31 }],
  leaseUntil: 4_000_000_000,
};

let cleanup: (() => void) | undefined;
afterEach(() => {
  cleanup?.();
  vi.unstubAllGlobals();
  cleanup = undefined;
});

function hud(
  room: RoomState,
  locale: (typeof WORLDS_LOCALES)[number] = 'en',
  notice: string | null = null
) {
  const actions = { onJoin: vi.fn(), onLeave: vi.fn(), onMove: vi.fn() };
  const element = (next: RoomState, message: string | null) => (
    <ExploreMultiplayerHud
      t={createWorldsTranslator(locale)}
      room={next}
      loginHref="/worlds/login"
      notice={message}
      {...actions}
    />
  );
  const view = renderForTest(element(room, notice));
  cleanup = view.unmount;
  return {
    container: view.container,
    update: (next: RoomState, message: string | null = null) =>
      view.rerender(element(next, message)),
    ...actions,
  };
}

const liveStatus = (container: HTMLElement) =>
  container.querySelector('[role="status"]');

describe('ExploreMultiplayerHud', () => {
  it('keeps one live status region across room changes', () => {
    const view = hud({ status: 'idle' });
    const region = liveStatus(view.container);
    expect(region?.textContent).toBe('Not in a room');
    view.update({ status: 'unavailable' });
    expect(liveStatus(view.container)).toBe(region);
    expect(region?.textContent).toBe('');
    expect(view.container.querySelector('[role="alert"]')).not.toBeNull();
    view.update({ status: 'joining' });
    expect(liveStatus(view.container)).toBe(region);
    expect(region?.textContent).toBe('Joining room…');
    expect(view.container.querySelector('[role="alert"]')).toBeNull();
  });

  it.each(WORLDS_LOCALES)(
    'labels every %s direction button and describes the keys',
    (locale) => {
      const t = createWorldsTranslator(locale);
      const view = hud(joined, locale);
      for (const direction of ['north', 'west', 'south', 'east'] as const) {
        clickOn(
          buttonNamed(view.container, t(`explore.hud.directions.${direction}`))
        );
      }
      expect(view.onMove.mock.calls).toEqual([
        [0, -0.5],
        [-0.5, 0],
        [0, 0.5],
        [0.5, 0],
      ]);
      const fieldset = view.container.querySelector('fieldset');
      expect(fieldset?.querySelector('legend')?.textContent).toBe(
        t('explore.hud.movement_label')
      );
      expect(descriptionOf(fieldset)).toBe(t('explore.hud.keyboard_hint'));
    }
  );

  it('announces a blocked move through an existing region', () => {
    const view = hud(joined);
    const notice = () =>
      view.container.querySelector('[data-testid="explore-hud-notice"]');
    const region = notice();
    expect(region?.getAttribute('role')).toBe('status');
    expect(region?.textContent).toBe('');
    view.update(joined, 'Blocked by Booth 1.');
    expect(notice()).toBe(region);
    expect(region?.textContent).toBe('Blocked by Booth 1.');
  });

  it('offers named join or leave, and sign-in only outside the room', async () => {
    const binding = 'a'.repeat(43);
    vi.stubGlobal('fetch', async () =>
      Response.json({ label: 'a***@example.test', binding })
    );
    const view = hud({ status: 'idle' });
    clickOn(buttonNamed(view.container, 'Check account'));
    await settle();
    expect(view.onJoin).not.toHaveBeenCalled();
    clickOn(buttonNamed(view.container, 'Join as a***@example.test'));
    expect(view.onJoin).toHaveBeenCalledExactlyOnceWith(binding);
    expect(view.container.querySelector('fieldset')).toBeNull();
    view.update(joined);
    expect(view.container.querySelector('a')).toBeNull();
    clickOn(buttonNamed(view.container, 'Leave room'));
    expect(view.onLeave).toHaveBeenCalledOnce();
  });
});

describe('ExploreHallMap on narrow screens', () => {
  function map(x: number) {
    return (
      <ExploreHallMap
        t={createWorldsTranslator('en')}
        matchedIds={null}
        selectedId={null}
        onSelect={() => {}}
        self={{ id: 'me', x, z: 20 }}
      />
    );
  }

  it('scrolls the plan, not the page, to keep the player in view', () => {
    const view = renderForTest(map(21));
    cleanup = view.unmount;
    const box = view.container.querySelector('section') as HTMLElement;
    Object.defineProperty(box, 'scrollWidth', { value: 560 });
    Object.defineProperty(box, 'clientWidth', { value: 320 });
    view.rerender(map(40));
    expect(box.scrollLeft).toBeCloseTo((40 / 42) * 560 - 160, 0);
  });

  it('keeps the booth list semantics', () => {
    const view = renderForTest(map(21));
    cleanup = view.unmount;
    const list = view.container.querySelector('ul');
    expect(list?.getAttribute('aria-label')).toBe('Booths');
    expect(list?.querySelectorAll(':scope > li > button')).toHaveLength(55);
  });
});

it('keeps hall avatar markers free of role and outfit captions', () => {
  const self = {
    ...joined.self,
    role: 'Fixture host',
    outfit: 'Fixture jacket',
  };
  const peer = {
    id: 'p1',
    x: 20,
    z: 31,
    role: 'Fixture visitor',
    outfit: 'Fixture hat',
  };
  const view = renderForTest(
    <ExploreHallMap
      t={createWorldsTranslator('en')}
      matchedIds={null}
      selectedId={null}
      onSelect={() => {}}
      self={self}
      peers={[peer]}
    />
  );
  cleanup = view.unmount;

  const markers = [
    ...view.container.querySelectorAll('[role="img"][data-marker]'),
  ];
  expect(markers.map((marker) => marker.getAttribute('data-marker'))).toEqual([
    'peer',
    'self',
  ]);
  expect(markers.map((marker) => marker.textContent)).toEqual(['', '']);
  const visibleCopy = view.container.textContent;
  for (const caption of [self.role, self.outfit, peer.role, peer.outfit])
    expect(visibleCopy).not.toContain(caption);
});
