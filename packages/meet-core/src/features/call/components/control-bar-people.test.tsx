// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { NuqsTestingAdapter } from 'nuqs/adapters/testing';
import { NextIntlClientProvider } from 'next-intl';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import { type CallPanel, ControlBar } from './control-bar';

const noAction = () => undefined;
const PEOPLE = 'Attendees (2)';

beforeEach(() => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function bar(
  activePanel: CallPanel,
  props: Partial<ComponentProps<typeof ControlBar>> = {}
) {
  return (
    <NextIntlClientProvider locale="en" messages={messages}>
      <NuqsTestingAdapter>
        <ControlBar
          activePanel={activePanel}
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
          leading={<span>42 min left</span>}
          {...props}
        />
      </NuqsTestingAdapter>
    </NextIntlClientProvider>
  );
}

const rendered = [{ width: 40, height: 40 }] as unknown as DOMRectList;
const lead = () =>
  screen.getByRole('group', { name: messages.meet.call.control_bar })
    .firstElementChild as HTMLElement;

it('puts people just left of chat in the centre row, never by the clocks or Leave', () => {
  render(bar(null));
  const people = screen.getAllByRole('button', { name: PEOPLE });
  expect(people).toHaveLength(1);
  expect(lead().contains(people[0]!)).toBe(false);
  const [chat] = screen.getAllByRole('button', { name: 'Chat' });
  expect(
    people[0]!.compareDocumentPosition(chat!) & Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy();
  // Both sit in the bar's centre group, people first; Leave stands apart.
  const centre = lead().nextElementSibling!;
  expect(centre.contains(people[0]!)).toBe(true);
  expect(centre.contains(chat!)).toBe(true);
  const leave = screen.getByRole('button', { name: messages.meet.call.leave });
  expect(centre.contains(leave)).toBe(false);
});

it('returns focus to the people control when its panel closes', () => {
  const { rerender } = render(bar('participants'));
  const [people] = screen.getAllByRole('button', { name: PEOPLE });
  vi.spyOn(people!, 'getClientRects').mockReturnValue(rendered);
  (document.activeElement as HTMLElement | null)?.blur();
  rerender(bar(null));
  expect(document.activeElement).toBe(people);
});

it('leaves focus alone when it already moved elsewhere', () => {
  const { rerender } = render(bar('participants'));
  const [people] = screen.getAllByRole('button', { name: PEOPLE });
  vi.spyOn(people!, 'getClientRects').mockReturnValue(rendered);
  const [chat] = screen.getAllByRole('button', { name: 'Chat' });
  chat!.focus();
  rerender(bar('chat'));
  expect(document.activeElement).toBe(chat);
});
