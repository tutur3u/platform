// @vitest-environment jsdom
import { act, cleanup, fireEvent } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import type { ReactNode } from 'react';
import { hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import { NewMeetingButton } from './new-meeting-button';
import { NewMeetingSplitButton } from './new-meeting-split-button';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  toast: vi.fn(),
  ApiError: class InternalApiError extends Error {
    constructor(readonly status: number) {
      super(`HTTP ${status}`);
    }
  },
}));
vi.mock('@tuturuuu/internal-api', () => ({
  createWorkspaceMeeting: mocks.create,
  InternalApiError: mocks.ApiError,
}));
vi.mock('@tuturuuu/ui/sonner', () => ({ toast: { error: mocks.toast } }));

const NEW_MEETING = messages.meet.meetings.create;
const NEW_MEETING_ENDED = messages.meet.call.new_meeting;

function Intl({ children }: { children: ReactNode }) {
  return (
    <NextIntlClientProvider locale="en" messages={messages}>
      {children}
    </NextIntlClientProvider>
  );
}

let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  document.body.innerHTML = '';
  cleanup();
});

function button(container: ParentNode, label: string) {
  const node = [...container.querySelectorAll('button')].find((candidate) =>
    candidate.textContent?.includes(label)
  );
  if (!node) throw new Error(`${label} is missing`);
  return node;
}

function serve(element: ReactNode) {
  const container = document.createElement('div');
  container.innerHTML = renderToString(element);
  document.body.append(container);
  return container;
}

function hydrate(container: HTMLElement, element: ReactNode) {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  act(() => {
    root = hydrateRoot(container, element);
  });
  // A hydration mismatch would mean the server and client disagree.
  expect(errors).not.toHaveBeenCalled();
  errors.mockRestore();
}

const split = (onStart: () => void, busy = false) => (
  <Intl>
    <NewMeetingSplitButton busy={busy} onSchedule={vi.fn()} onStart={onStart} />
  </Intl>
);

it('serves both halves of New meeting busy until their handlers exist', () => {
  const container = serve(split(vi.fn()));
  const start = button(container, NEW_MEETING);
  expect(start.disabled).toBe(true);
  expect(start.getAttribute('aria-busy')).toBe('true');
  expect(start.getAttribute('data-hydrated')).toBe('false');
  expect(start.querySelector('.animate-spin')).not.toBeNull();
  const options = container.querySelector<HTMLButtonElement>(
    `button[aria-label="${messages.meet.meetings.create_options}"]`
  );
  expect(options?.disabled).toBe(true);
});

it('starts a meeting on the first press after hydration', () => {
  const onStart = vi.fn();
  const container = serve(split(onStart));
  hydrate(container, split(onStart));
  const start = button(container, NEW_MEETING);
  expect(start.disabled).toBe(false);
  expect(start.getAttribute('aria-busy')).toBe('false');
  expect(start.querySelector('.animate-spin')).toBeNull();
  fireEvent.click(start);
  expect(onStart).toHaveBeenCalledTimes(1);
});

it('keeps New meeting busy while a create is in flight', () => {
  const container = serve(split(vi.fn()));
  hydrate(container, split(vi.fn()));
  act(() => root?.render(split(vi.fn(), true)));
  const start = button(container, NEW_MEETING);
  expect(start.disabled).toBe(true);
  expect(start.getAttribute('aria-busy')).toBe('true');
});

it('serves the ended-screen New meeting busy, then enables it once hydrated', () => {
  const element = (
    <Intl>
      <NewMeetingButton wsId="ws" />
    </Intl>
  );
  const container = serve(element);
  const served = button(container, NEW_MEETING_ENDED);
  expect(served.disabled).toBe(true);
  expect(served.getAttribute('aria-busy')).toBe('true');
  hydrate(container, element);
  const live = button(container, NEW_MEETING_ENDED);
  expect(live.disabled).toBe(false);
  expect(live.getAttribute('aria-busy')).toBe('false');
});

it.each([
  [
    'a lost session asks to sign in again',
    () => new mocks.ApiError(401),
    messages.meet.collaboration.unavailable_sign_in,
  ],
  [
    'any other failure asks to try again',
    () => new Error('offline'),
    messages.meet.meetings.create_failed,
  ],
])('on a failed create, %s', async (_name, error, message) => {
  mocks.create.mockRejectedValueOnce(error());
  const element = (
    <Intl>
      <NewMeetingButton wsId="ws" />
    </Intl>
  );
  const container = serve(element);
  hydrate(container, element);
  await act(async () => {
    fireEvent.click(button(container, NEW_MEETING_ENDED));
  });
  expect(mocks.toast).toHaveBeenCalledWith(message);
  expect(button(container, NEW_MEETING_ENDED).disabled).toBe(false);
});
