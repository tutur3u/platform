// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { TooltipProvider } from '@tuturuuu/ui/tooltip';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';

const state = vi.hoisted(() => ({
  consent: null as unknown,
  voice: null as null | { muted: boolean },
  opener: null as null | (() => void),
}));
vi.mock('./use-room-mira', () => ({
  useRoomMiraConsent: () => ({ data: state.consent }),
}));
vi.mock('../hooks/use-mira-room-voice', () => ({
  useMiraRoomVoiceContext: () => ({ voice: state.voice }),
}));
vi.mock('./mira-control-request', () => ({
  useMiraControlOpener: () => state.opener,
}));

import { MeetAiStatus } from './meet-ai-status';

const ai = messages.meet.call.ai_status;
const accepted = {
  available: true,
  acceptance: { acceptorName: 'QA Host', capabilities: ['chat', 'notes'] },
  pausing: false,
};

function show() {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <TooltipProvider>
        <MeetAiStatus meetingId="room" />
      </TooltipProvider>
    </NextIntlClientProvider>
  );
}

beforeEach(() => {
  state.consent = null;
  state.voice = null;
  state.opener = null;
});
afterEach(cleanup);

it.each([
  ['no consent data', null],
  ['Meet AI unavailable', { ...accepted, available: false }],
  ['nobody turned room Mira on', { ...accepted, acceptance: null }],
  ['room Mira is pausing', { ...accepted, pausing: true }],
])('stays out of the bar when %s', (_case, consent) => {
  state.consent = consent;
  show();
  expect(document.querySelector('[data-slot="meet-ai-status"]')).toBeNull();
});

it('names who turned Mira on and opens the one Mira control when it can', () => {
  state.consent = accepted;
  state.opener = vi.fn();
  show();
  const badge = screen.getByRole('button', {
    name: ai.on_by.replace('{name}', 'QA Host'),
  });
  expect(badge.getAttribute('aria-haspopup')).toBe('dialog');
  expect(badge.textContent).toContain(ai.on);
  fireEvent.click(badge);
  expect(state.opener).toHaveBeenCalledTimes(1);
});

it('lists what Mira may do in its own popover when no control registers', async () => {
  state.consent = accepted;
  show();
  fireEvent.click(
    screen.getByRole('button', { name: ai.on_by.replace('{name}', 'QA Host') })
  );
  expect(await screen.findByText(ai.can_heading)).toBeTruthy();
  expect(screen.getByText(ai.can_chat)).toBeTruthy();
  expect(screen.getByText(ai.can_notes)).toBeTruthy();
  expect(screen.queryByText(ai.can_captions)).toBeNull();
});

it("shows while only Mira's voice is in the call, and says when it is paused", async () => {
  state.voice = { muted: true };
  show();
  fireEvent.click(screen.getByRole('button', { name: ai.on }));
  expect((await screen.findByRole('status')).textContent).toBe(
    ai.voice_paused
  );
  expect(screen.queryByText(ai.can_heading)).toBeNull();
});
