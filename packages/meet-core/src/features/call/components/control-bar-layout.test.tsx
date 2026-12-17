// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { NuqsTestingAdapter } from 'nuqs/adapters/testing';
import { NextIntlClientProvider } from 'next-intl';
import type { ComponentProps } from 'react';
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
    expect(control.className).toContain('bg-destructive/15');
    expect(control.className).toContain('border-destructive/40');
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
    expect(control.className).not.toContain('bg-destructive/15');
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
  show();
  const names = within(controlBar())
    .getAllByRole('button')
    .map((button) => button.getAttribute('aria-label'));
  expect(names[2]).toBe(call.raise_hand);
  expect(names).toHaveLength(5);
});
