// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import type { CallState } from '../lib/call-state';

vi.mock('./call-clock', () => ({
  CallTimers: () => <span data-testid="timers">12:00</span>,
}));
vi.mock('./meeting-info-dialog', () => ({
  MeetingInfoButton: () => <button type="button">Meeting info</button>,
}));
vi.mock('./room-time-details', () => ({ MeetingRoomTime: () => null }));
vi.mock('./call-top-bar', () => ({ CallTopBarConnection: () => null }));
vi.mock('./meet-ai-status', () => ({
  MeetAiStatus: () => (
    <button type="button" data-slot="meet-ai-status">
      Mira on
    </button>
  ),
}));

import { CallHeader } from './call-header';

const call = messages.meet.call;

function show({
  recording = false,
  connection = 'open' as const,
}: { recording?: boolean; connection?: 'open' | 'connecting' } = {}) {
  const state = {
    settings: { transport: 'sfu' },
    recording: { state: recording ? 'recording' : 'idle' },
  } as unknown as CallState;
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <CallHeader
        canManage={false}
        connection={connection}
        meetingId="room"
        onRenamed={() => undefined}
        onRetry={() => undefined}
        solo={false}
        state={state}
        status={<span>transcript notice</span>}
        title="QA standup"
      />
    </NextIntlClientProvider>
  );
}

const optional = () =>
  document.querySelector('[data-slot="call-status-optional"]') as HTMLElement;

afterEach(cleanup);

it('keeps recording, the Mira badge and the transcript notice out of the group that can wrap away', () => {
  show({ recording: true });
  const cluster = screen.getByRole('group', { name: call.bar.status });
  const rec = cluster.querySelector('[data-slot="call-recording-status"]');
  const mira = cluster.querySelector('[data-slot="meet-ai-status"]');
  const notice = screen.getByText('transcript notice');
  for (const item of [rec, mira, notice]) {
    expect(item).toBeTruthy();
    expect(optional().contains(item)).toBe(false);
  }
  // Narrow bars show only the dot; its name stays for screen readers.
  expect(rec?.textContent).toBe(call.recording);
  expect(rec?.querySelector('.max-xl\\:sr-only')?.textContent).toBe(
    call.recording
  );
});

it('puts the clocks, meeting info and the shield in the optional group, shield last', () => {
  show();
  const group = optional();
  expect(group.className).toContain('overflow-hidden');
  expect(group.className).toContain('flex-wrap');
  const timers = screen.getByTestId('timers');
  const info = screen.getByRole('button', { name: 'Meeting info' });
  const shield = screen.getByRole('button', { name: call.security.label });
  for (const item of [timers, info, shield])
    expect(group.contains(item)).toBe(true);
  expect(group.lastElementChild?.contains(shield)).toBe(true);
});

it('shows no recording mark when nothing is recorded and no shield before the call connects', () => {
  show({ connection: 'connecting' });
  expect(
    document.querySelector('[data-slot="call-recording-status"]')
  ).toBeNull();
  expect(
    screen.queryByRole('button', { name: call.security.label })
  ).toBeNull();
  // The title stays the cluster's heading for screen readers.
  expect(screen.getByRole('heading', { name: 'QA standup' })).toBeTruthy();
});

it('makes optional items that wrap to the clipped row inert, so focus skips them', () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
  const isGroup = (node: Element) =>
    node.getAttribute('data-slot') === 'call-status-optional';
  const height = vi
    .spyOn(Element.prototype, 'clientHeight', 'get')
    .mockImplementation(function (this: Element) {
      return isGroup(this) ? 36 : 0;
    });
  const box = vi
    .spyOn(Element.prototype, 'getBoundingClientRect')
    .mockImplementation(function (this: Element) {
      // The shield no longer fits and drops to the second row.
      const top =
        this.getAttribute('data-slot') === 'call-security-status' ? 42 : 0;
      return { top, height: 36 } as DOMRect;
    });
  try {
    show();
    const shield = screen.getByRole('button', {
      name: call.security.label,
      hidden: true,
    });
    expect(shield.hasAttribute('inert')).toBe(true);
    expect(screen.getByTestId('timers').hasAttribute('inert')).toBe(false);
    expect(
      screen.getByRole('button', { name: 'Meeting info' }).closest('[inert]')
    ).toBeNull();
  } finally {
    height.mockRestore();
    box.mockRestore();
    vi.unstubAllGlobals();
  }
});
