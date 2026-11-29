// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MEET_OPEN_IN_STORAGE_KEY } from '../lib/open-in-app';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

const ANDROID =
  'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';
const assign = vi.fn();

async function show(path: string, userAgent = ANDROID) {
  vi.resetModules();
  vi.stubGlobal('navigator', { ...navigator, userAgent });
  vi.stubGlobal('location', {
    ...window.location,
    href: `https://meet.tuturuuu.com${path}`,
    assign,
  });
  const { OpenInAppChoice } = await import('./open-in-app-choice');
  render(<OpenInAppChoice />);
}

beforeEach(() => {
  localStorage.clear();
  assign.mockReset();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('offers the app on a phone and remembers Continue in browser', async () => {
  await show('/r/abc123-def456');
  expect(screen.getByText('title')).toBeTruthy();
  expect(
    screen.getByRole('link', { name: 'app' }).getAttribute('href')
  ).toContain('intent://tuturuuu.com/meet/r/abc123-def456');
  act(() => fireEvent.click(screen.getByRole('button', { name: 'browser' })));
  expect(screen.queryByText('title')).toBeNull();
  expect(localStorage.getItem(MEET_OPEN_IN_STORAGE_KEY)).toBe('browser');
  expect(assign).not.toHaveBeenCalled();
});

it('remembers Open in app without launching it twice', async () => {
  await show('/r/abc123-def456');
  act(() => fireEvent.click(screen.getByRole('link', { name: 'app' })));
  expect(localStorage.getItem(MEET_OPEN_IN_STORAGE_KEY)).toBe('app');
  expect(assign).not.toHaveBeenCalled();
});

it('opens the app directly once chosen, with a way back to the browser', async () => {
  localStorage.setItem(MEET_OPEN_IN_STORAGE_KEY, 'app');
  await show('/r/abc123-def456');
  expect(screen.getByText('opening')).toBeTruthy();
  expect(assign).toHaveBeenCalledTimes(1);
  act(() => fireEvent.click(screen.getByRole('button', { name: 'browser' })));
  expect(screen.queryByText('opening')).toBeNull();
});

it('stays hidden for opted-out links, desktops and remembered browsers', async () => {
  await show('/r/abc123-def456?native=0');
  expect(screen.queryByText('title')).toBeNull();
  cleanup();
  await show('/r/abc123-def456', 'Mozilla/5.0 (Windows NT 10.0) Chrome/131.0');
  expect(screen.queryByText('title')).toBeNull();
  cleanup();
  localStorage.setItem(MEET_OPEN_IN_STORAGE_KEY, 'browser');
  await show('/r/abc123-def456');
  expect(screen.queryByText('title')).toBeNull();
  expect(assign).not.toHaveBeenCalled();
});
