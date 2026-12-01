// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import en from '../../../../../apps/meet/messages/en.json';
import {
  clearMiraEnableRequest,
  registerMiraEnableHost,
  useMiraEnableRequest,
} from '../live-assistant/mira-enable-request';
import { MiraBlockedNotice } from './mira-blocked-notice';

vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const copy = en.meet.ai_refusal;
const blocked = (viewerIsOwner: boolean) =>
  Object.assign(new Error('refused'), {
    meetAiRefusal: { code: 'terms_required', viewerIsOwner },
  });

let request: ReturnType<typeof useMiraEnableRequest> = null;
function Probe() {
  request = useMiraEnableRequest();
  return null;
}

afterEach(() => {
  cleanup();
  clearMiraEnableRequest();
  request = null;
});

function show(error: unknown, retry = vi.fn()) {
  render(
    <NextIntlClientProvider locale="en" messages={en}>
      <MiraBlockedNotice error={error} meetingId="room" retry={retry}>
        <p>surface error</p>
      </MiraBlockedNotice>
      <Probe />
    </NextIntlClientProvider>
  );
  return retry;
}

it('keeps the surface message for failures that are not a Mira block', () => {
  show(new Error('network'));
  expect(screen.getByText('surface error')).toBeTruthy();
});

it('lets an owner, admin or staff accept in place, then repeats the action', async () => {
  const release = registerMiraEnableHost();
  const retry = show(blocked(true));
  expect(screen.queryByText('surface error')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: copy.accept_terms }));
  expect(request).toMatchObject({ meetingId: 'room', reason: 'workspace' });
  expect(retry).not.toHaveBeenCalled();
  await request?.onEnabled?.();
  expect(retry).toHaveBeenCalledOnce();
  release();
});

it('gives everyone else Request fix', () => {
  const release = registerMiraEnableHost();
  show(blocked(false));
  expect(screen.getByRole('button', { name: copy.request_fix })).toBeTruthy();
  expect(screen.queryByRole('button', { name: copy.accept_terms })).toBeNull();
  release();
});

it('keeps the surface message for transient refusals', () => {
  show(
    Object.assign(new Error('conflict'), {
      meetAiRefusal: { code: 'temporary_error_retry' },
    })
  );
  expect(screen.getByText('surface error')).toBeTruthy();
});
