// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Toaster } from '../sonner';
import { carrySessionEndNotice } from './session-end-notice';

const MESSAGE = 'The old session may still be open.';
const stored = () => JSON.stringify({ ...window.sessionStorage });

beforeEach(() => {
  window.sessionStorage.clear();
  vi.stubGlobal('matchMedia', () => ({
    addEventListener: () => {},
    matches: false,
    removeEventListener: () => {},
  }));
});
afterEach(() => {
  cleanup();
  toast.dismiss();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('shows on the next page, keeps only its text and shows once', async () => {
  carrySessionEndNotice(MESSAGE);
  expect(screen.queryByText(MESSAGE)).toBeNull();
  expect(
    Object.keys(JSON.parse(Object.values(window.sessionStorage)[0]))
  ).toEqual(['at', 'message']);

  render(<Toaster />);

  await screen.findByText(MESSAGE);
  await waitFor(() => expect(stored()).toBe('{}'), { timeout: 4000 });
});

it('passes a page that only redirects', async () => {
  carrySessionEndNotice(MESSAGE);
  render(<Toaster />).unmount();
  expect(stored()).toContain(MESSAGE);
  render(<Toaster />);
  await screen.findByText(MESSAGE);
});

it('does not show on a much later visit', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  carrySessionEndNotice(MESSAGE);
  vi.setSystemTime(Date.now() + 6 * 60_000);
  render(<Toaster />);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(screen.queryByText(MESSAGE)).toBeNull();
});
