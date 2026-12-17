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
  // Leave keeps a gap from More so nobody leaves by accident.
  const leave = within(bar).getByRole('button', { name: call.leave });
  expect(leave.parentElement?.className).toContain('ms-3');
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
