// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { NuqsTestingAdapter } from 'nuqs/adapters/testing';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { NextIntlClientProvider } from 'next-intl';
import { type ComponentProps, useEffect, useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import {
  CallPhoneHeaderProvider,
  CallPhoneHeaderSlot,
} from './call-phone-header';
import { ControlBar } from './control-bar';

const call = messages.meet.call;
const noAction = () => undefined;

/** Phones match `(max-width: 767px)`; everything else reads as a wide screen. */
function viewport(phone: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: query.includes('max-width: 767px') ? phone : !phone,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
  );
}

function show(props: Partial<ComponentProps<typeof ControlBar>> = {}) {
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <NuqsTestingAdapter>
        <CallPhoneHeaderProvider>
          <CallPhoneHeaderSlot />
          <ControlBar
            activePanel={null}
            cameraOn
            handRaised={false}
            micOn
            onLeave={noAction}
            onToggleCamera={noAction}
            onToggleHand={noAction}
            onToggleMic={noAction}
            onTogglePanel={noAction}
            onToggleScreen={noAction}
            participantCount={2}
            screenOn={false}
            unreadChat={0}
            waitingCount={0}
            status={<span>status cluster</span>}
            {...props}
          />
        </CallPhoneHeaderProvider>
      </NuqsTestingAdapter>
    </NextIntlClientProvider>
  );
}

const controlBar = () => screen.getByRole('group', { name: call.control_bar });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.documentElement.style.fontSize = '';
  Reflect.deleteProperty(document.documentElement, 'clientWidth');
});

/** Sets the layout viewport's width, which jsdom reports as 0. */
function layoutWidth(px: number) {
  Object.defineProperty(document.documentElement, 'clientWidth', {
    configurable: true,
    value: px,
  });
}

/** A 1024 px window (jsdom's) whose root font size large text or zoom sets. */
function wideWindowAt(rootFontSize: string) {
  viewport(false);
  document.documentElement.style.fontSize = rootFontSize;
}

it('keeps Stop sharing usable while the share is still starting', () => {
  viewport(false);
  const onToggleScreen = vi.fn();
  const busyDevices = { screen: true };
  show({ busyDevices, onToggleScreen, screenOn: true });
  const stop = screen.getByRole('button', { name: call.stop_sharing });
  expect((stop as HTMLButtonElement).disabled).toBe(false);
  fireEvent.click(stop);
  expect(onToggleScreen).toHaveBeenCalledOnce();
  cleanup();

  // Before anything is shared, a second press must not ask again.
  show({ busyDevices, onToggleScreen, screenOn: false });
  const start = screen.getByRole('button', { name: call.share_screen });
  expect((start as HTMLButtonElement).disabled).toBe(true);
});

it('keeps mute and camera off usable while either is still starting', () => {
  viewport(false);
  const onToggleMic = vi.fn();
  const onToggleCamera = vi.fn();
  const busyDevices = { camera: true, microphone: true };
  show({
    busyDevices,
    cameraOn: true,
    micOn: true,
    onToggleCamera,
    onToggleMic,
  });
  fireEvent.click(screen.getByRole('button', { name: call.mute }));
  fireEvent.click(screen.getByRole('button', { name: call.camera_off }));
  expect(onToggleMic).toHaveBeenCalledOnce();
  expect(onToggleCamera).toHaveBeenCalledOnce();
});

it('marks a muted mic and a camera that is off by shape and pressed state, not colour alone', () => {
  viewport(false);
  show({ micOn: false, cameraOn: false });
  const mic = screen.getByRole('button', { name: call.unmute });
  const camera = screen.getByRole('button', { name: call.camera_on });
  for (const control of [mic, camera]) {
    expect(control.getAttribute('aria-pressed')).toBe('true');
    // Filled, and the slashed icon in destructive.
    expect(control.className).toContain('bg-foreground/15');
    expect(control.querySelector('svg')?.getAttribute('class')).toContain(
      'text-destructive'
    );
  }
  // The slashed icons replace the plain ones.
  expect(mic.querySelector('svg')?.getAttribute('class')).toMatch(/mic-off/);
  expect(camera.querySelector('svg')?.getAttribute('class')).toMatch(
    /video-off/
  );
});

it('leaves a live mic and camera plain and unpressed', () => {
  viewport(false);
  show();
  for (const name of [call.mute, call.camera_off]) {
    const control = screen.getByRole('button', { name });
    expect(control.getAttribute('aria-pressed')).toBe('false');
    expect(control.className).not.toContain('bg-foreground/15');
    expect(control.querySelector('svg')?.getAttribute('class')).not.toContain(
      'text-destructive'
    );
  }
});

it('keeps one row on wide screens: status first, then the controls, then Leave apart from More', () => {
  viewport(false);
  show();
  const bar = controlBar();
  expect(bar.getAttribute('data-layout')).toBeNull();
  expect(bar.firstElementChild?.textContent).toBe('status cluster');
  const leave = within(bar).getByRole('button', { name: call.leave });
  const more = within(bar).getByRole('button', { name: call.more_actions });
  expect(bar.lastElementChild?.contains(leave)).toBe(true);
  expect(bar.lastElementChild?.contains(more)).toBe(false);
  expect(
    document.querySelector('[data-slot="call-phone-header-controls"]')
  ).toBeNull();
});

it('gives phones five controls in the bar and moves status, People and Chat to the header', () => {
  viewport(true);
  show({ deviceControls: <button type="button">Audio</button> });
  const bar = controlBar();
  expect(bar.getAttribute('data-layout')).toBe('phone');
  const names = within(bar)
    .getAllByRole('button')
    .map((button) => button.getAttribute('aria-label') ?? button.textContent);
  expect(names).toEqual([
    call.mute,
    call.camera_off,
    'Audio',
    call.more_actions,
    call.leave,
  ]);
  const header = document.querySelector(
    '[data-slot="call-phone-header"]'
  ) as HTMLElement;
  expect(within(header).getByText('status cluster')).toBeTruthy();
  const pill = header.querySelector(
    '[data-slot="call-phone-header-controls"]'
  ) as HTMLElement;
  expect(within(pill).getByRole('button', { name: call.chat })).toBeTruthy();
  // The controls sit together, with the row's one gap before Leave too.
  expect(bar.className).toContain('justify-center');
  const leave = within(bar).getByRole('button', { name: call.leave });
  expect(leave.parentElement?.dataset.slot).toBe('call-phone-leave');
  expect(leave.parentElement?.className).not.toMatch(/\bm[sx]?-/);
});

it('puts Raise hand in the audio slot on phones without an audio control', () => {
  viewport(true);
  // Presence-only rooms have no mic, camera or audio control.
  show({ presenceOnly: true });
  const names = within(controlBar())
    .getAllByRole('button')
    .map((button) => button.getAttribute('aria-label'));
  expect(names).toEqual([call.raise_hand, call.more_actions, call.leave]);
});

it('keeps the Activities menu mounted on phones, so More can open it', () => {
  viewport(true);
  show({ activities: <button type="button">Activities hub</button> });
  const hub = screen.getByRole('button', {
    name: 'Activities hub',
    hidden: true,
  });
  expect(hub.closest('.hidden')).toBeTruthy();
});

it('keeps the status and room controls mounted when the layout crosses 768 px', () => {
  const listeners = new Set<() => void>();
  let phone = true;
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      get matches() {
        return query.includes('max-width: 767px') ? phone : !phone;
      },
      addEventListener: (_: string, listener: () => void) =>
        listeners.add(listener),
      removeEventListener: (_: string, listener: () => void) =>
        listeners.delete(listener),
    }))
  );
  const mounts = { status: 0, room: 0 };
  function Stateful({ name }: { name: 'status' | 'room' }) {
    const [count, setCount] = useState(0);
    useEffect(() => {
      mounts[name] += 1;
    }, [name]);
    return (
      <button type="button" onClick={() => setCount(count + 1)}>
        {name} {count}
      </button>
    );
  }
  show({
    status: <Stateful name="status" />,
    roomControls: <Stateful name="room" />,
  });
  const header = () =>
    document.querySelector('[data-slot="call-phone-header"]') as HTMLElement;
  fireEvent.click(within(header()).getByRole('button', { name: 'status 0' }));
  fireEvent.click(within(header()).getByRole('button', { name: 'room 0' }));
  act(() => {
    phone = false;
    for (const listener of listeners) listener();
  });
  const bar = controlBar();
  expect(bar.getAttribute('data-layout')).toBeNull();
  expect(within(bar).getByRole('button', { name: 'status 1' })).toBeTruthy();
  expect(within(bar).getByRole('button', { name: 'room 1' })).toBeTruthy();
  expect(header().querySelector('button')).toBeNull();
  act(() => {
    phone = true;
    for (const listener of listeners) listener();
  });
  expect(
    within(header()).getByRole('button', { name: 'status 1' })
  ).toBeTruthy();
  expect(mounts).toEqual({ status: 1, room: 1 });
});

it('keeps People and Chat reachable from More on phones, for stage fullscreen', () => {
  viewport(true);
  show();
  fireEvent.click(
    within(controlBar()).getByRole('button', { name: call.more_actions })
  );
  const slot = document.querySelector(
    '[data-slot="call-more-fullscreen-only"]'
  ) as HTMLElement;
  // Shown only under html[data-stage-fullscreen] (meet-phone.css).
  expect(slot).toBeTruthy();
  expect(within(slot).getAllByRole('button').length).toBeGreaterThanOrEqual(2);
});

/**
 * Lays the phone row out as `width` px with 88 px controls (200% text).
 * The gap shrinks to 4 px before a control has to move into More.
 */
function phoneRow(width: number | (() => number)) {
  const spies = [
    vi
      .spyOn(HTMLElement.prototype, 'clientWidth', 'get')
      .mockImplementation(function (this: HTMLElement) {
        if (this.dataset.layout !== 'phone') return 0;
        return typeof width === 'number' ? width : width();
      }),
    vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        const leave = this.querySelector(`[aria-label="${call.leave}"]`);
        return { width: leave ? 88 : 0 } as DOMRect;
      }),
  ];
  const style = window.getComputedStyle;
  spies.push(
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => {
      const real = style(element);
      const node = element as HTMLElement;
      const overrides: Record<string, string> =
        node.dataset.layout === 'phone'
          ? { paddingLeft: '0', paddingRight: '0' }
          : {};
      if (Object.keys(overrides).length === 0) return real;
      return new Proxy(real, {
        get: (target, key) => {
          if (typeof key === 'string' && key in overrides)
            return overrides[key];
          const value = Reflect.get(target, key, target);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
    })
  );
  return () => {
    for (const spy of spies) spy.mockRestore();
  };
}

const shownInBar = () =>
  within(controlBar())
    .getAllByRole('button')
    .filter(
      (button) => !button.closest('.hidden') && !button.closest('.invisible')
    )
    .map((button) => button.getAttribute('aria-label') ?? button.textContent);

it('moves Camera into More first when the phone row fits four controls', () => {
  viewport(true);
  // Four need 4 x 88 + 3 x 4 = 364 px; five need 456.
  const restore = phoneRow(455);
  try {
    show({ deviceControls: <button type="button">Audio</button> });
    expect(shownInBar()).toEqual([
      call.mute,
      'Audio',
      call.more_actions,
      call.leave,
    ]);
    fireEvent.click(
      within(controlBar()).getByRole('button', { name: call.more_actions })
    );
    const menu = screen.getByRole('dialog', { name: call.more_actions });
    expect(
      within(menu).getByRole('button', { name: call.camera_off })
    ).toBeTruthy();
    expect(
      within(menu).queryByRole('button', { name: call.bar.audio })
    ).toBeNull();
  } finally {
    restore();
  }
});

it('keeps Mic, More and Leave and opens Audio from More when the row fits three', () => {
  viewport(true);
  // 200% text on a 390 px phone: three need 3 x 88 + 2 x 4 = 272 px,
  // four need 364, and without the gaps four would fit in 360.
  const restore = phoneRow(360);
  try {
    const openAudio = vi.fn();
    show({
      deviceControls: (
        <button type="button" onClick={openAudio}>
          Audio
        </button>
      ),
    });
    expect(shownInBar()).toEqual([call.mute, call.more_actions, call.leave]);
    fireEvent.click(
      within(controlBar()).getByRole('button', { name: call.more_actions })
    );
    const menu = screen.getByRole('dialog', { name: call.more_actions });
    expect(
      within(menu).getByRole('button', { name: call.camera_off })
    ).toBeTruthy();
    expect(
      within(menu).getByRole('button', { name: call.raise_hand })
    ).toBeTruthy();
    // Audio stays mounted under More, and its tile opens it.
    fireEvent.click(within(menu).getByRole('button', { name: call.bar.audio }));
    expect(openAudio).toHaveBeenCalledTimes(1);
  } finally {
    restore();
  }
});

it('leaves presence-only rooms their three controls in a narrow row', () => {
  viewport(true);
  const restore = phoneRow(300);
  try {
    show({ presenceOnly: true });
    expect(shownInBar()).toEqual([
      call.raise_hand,
      call.more_actions,
      call.leave,
    ]);
  } finally {
    restore();
  }
});

it('hands focus to More when the focused Camera moves into it', () => {
  viewport(true);
  const measures: (() => void)[] = [];
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        measures.push(callback);
      }
      observe() {}
      disconnect() {}
    }
  );
  let width = 530;
  const restore = phoneRow(() => width);
  try {
    show({ deviceControls: <button type="button">Audio</button> });
    const camera = within(controlBar()).getByRole('button', {
      name: call.camera_off,
    });
    camera.focus();
    // The text grows: the row now fits four, so Camera moves into More.
    width = 430;
    act(() => {
      for (const measure of measures) measure();
    });
    expect(camera.closest('.hidden')).toBeTruthy();
    expect(document.activeElement?.getAttribute('aria-label')).toBe(
      call.more_actions
    );
  } finally {
    restore();
  }
});

/** Audio as the call has it: a popover whose trigger the row may hide. */
function AudioPopover() {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button type="button">Audio</button>
      </PopoverTrigger>
      <PopoverContent aria-label="Audio panel">
        <button type="button">Leave group</button>
      </PopoverContent>
    </Popover>
  );
}

it('opens Audio from More and keeps it open once More has closed', async () => {
  viewport(true);
  const restore = phoneRow(360);
  try {
    show({ deviceControls: <AudioPopover /> });
    const more = within(controlBar()).getByRole('button', {
      name: call.more_actions,
    });
    fireEvent.click(more);
    const menu = screen.getByRole('dialog', { name: call.more_actions });
    fireEvent.click(within(menu).getByRole('button', { name: call.bar.audio }));
    // More's close-focus runs on a timer; it must not take focus back.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(screen.getByRole('dialog', { name: 'Audio panel' })).toBeTruthy();
    expect(
      screen.queryByRole('dialog', { name: call.more_actions })
    ).toBeNull();
  } finally {
    restore();
  }
});

it('shows Audio wanting attention on its More tile and on More', () => {
  viewport(true);
  const restore = phoneRow(360);
  try {
    show({
      deviceControls: <button type="button">Audio</button>,
      audioAttention: 'Microphone paused',
    });
    const more = within(controlBar()).getByRole('button', {
      name: call.more_actions,
    });
    expect(
      more.parentElement?.querySelector('[data-slot="call-more-attention"]') ??
        document.querySelector('[data-slot="call-more-attention"]')
    ).toBeTruthy();
    fireEvent.click(more);
    const menu = screen.getByRole('dialog', { name: call.more_actions });
    expect(
      within(menu).getByRole('button', {
        name: `${call.audio_control}: Microphone paused`,
      })
    ).toBeTruthy();
  } finally {
    restore();
  }
});

it('uses the phone layout on a 1024 px window with 200% text, and the wide bar at normal size', () => {
  // 1024 px is 32 root ems at 200% text, under the wide bar's 48.
  wideWindowAt('32px');
  show();
  expect(controlBar().getAttribute('data-layout')).toBe('phone');
  const header = document.querySelector(
    '[data-slot="call-phone-header"]'
  ) as HTMLElement;
  expect(within(header).getByText('status cluster')).toBeTruthy();
  cleanup();
  wideWindowAt('16px');
  show();
  expect(controlBar().getAttribute('data-layout')).toBeNull();
});

it('keeps More tiles and the Audio dot showing in the phone layout from 1024 px up', () => {
  wideWindowAt('32px');
  const restore = phoneRow(360);
  try {
    show({
      deviceControls: <button type="button">Audio</button>,
      audioAttention: 'Microphone paused',
    });
    const dot = document.querySelector(
      '[data-slot="call-more-attention"]'
    ) as HTMLElement;
    expect(dot.className).not.toMatch(/(md|lg):hidden/);
    fireEvent.click(
      within(controlBar()).getByRole('button', { name: call.more_actions })
    );
    const menu = screen.getByRole('dialog', { name: call.more_actions });
    const camera = within(menu).getByRole('button', { name: call.camera_off });
    for (let node = camera.parentElement; node && node !== menu;) {
      expect(node.className).not.toContain('lg:hidden');
      node = node.parentElement;
    }
  } finally {
    restore();
  }
});

it('keeps the wide bar when pinch zoom narrows the visual viewport', () => {
  // A 1024 px layout viewport zoomed in: some browsers shrink innerWidth.
  wideWindowAt('16px');
  layoutWidth(1024);
  vi.stubGlobal('innerWidth', 700);
  show();
  expect(controlBar().getAttribute('data-layout')).toBeNull();
});

it('tightens the phone row below 20 root ems and keeps it at normal text from 320 px', () => {
  viewport(true);
  layoutWidth(320);
  show();
  const row = controlBar();
  expect(row.className).toContain('px-3');
  cleanup();
  // 320 px at 200% text is 10 root ems.
  document.documentElement.style.fontSize = '32px';
  show();
  expect(controlBar().className).toContain('px-1');
  expect(controlBar().className).not.toContain('px-3');
});
