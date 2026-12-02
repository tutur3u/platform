// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import UnifiedAvailability from './unified-availability';

const state = vi.hoisted(() => ({
  user: null as { id: string } | null,
  setDisplayMode: vi.fn(),
}));
vi.mock('@tuturuuu/ui/hooks/time-blocking-provider', () => ({
  useTimeBlocking: () => ({
    user: state.user,
    setDisplayMode: state.setDisplayMode,
    filteredUserIds: [],
    planUsers: [{ id: 'a' }, { id: 'b' }],
    isDirty: false,
    handleSave: vi.fn(),
    isSaving: false,
    canUndo: false,
    canRedo: false,
    undo: vi.fn(),
    redo: vi.fn(),
  }),
}));
vi.mock('./all-availabilities', () => ({
  default: ({ showBestTimes }: { showBestTimes: boolean }) => (
    <div data-testid="group-grid" data-peak={String(showBestTimes)} />
  ),
}));
vi.mock('./availability-planner', () => ({
  default: () => <div data-testid="own-grid" />,
}));

const messages = (locale: string) =>
  JSON.parse(
    readFileSync(
      resolve(process.cwd(), '../../apps/meet/messages', `${locale}.json`),
      'utf8'
    )
  );

function Harness({ locale, plan }: { locale: string; plan: object }) {
  const [peakOnly, setPeakOnly] = useState(false);
  return (
    <NextIntlClientProvider locale={locale} messages={messages(locale)}>
      <UnifiedAvailability
        plan={plan as never}
        timeblocks={[]}
        peakOnly={peakOnly}
        onPeakOnlyChange={setPeakOnly}
      />
    </NextIntlClientProvider>
  );
}

function show(locale = 'en', plan: object = { id: 'p', dates: [] }) {
  const view = render(<Harness locale={locale} plan={plan} />);
  return {
    ...view,
    refresh: (next: object) =>
      view.rerender(<Harness locale={locale} plan={next} />),
  };
}

const choose = (name: string) =>
  fireEvent.mouseDown(screen.getByRole('tab', { name }), { button: 0 });

beforeEach(() => {
  state.user = null;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it('asks for an identity instead of opening the paint grid when nobody is signed in', () => {
  show();
  choose('Mine');

  expect(state.setDisplayMode).toHaveBeenCalledWith('account-switcher');
  expect(screen.getByTestId('group-grid')).toBeTruthy();
  expect(screen.queryByTestId('own-grid')).toBeNull();
});

it('switches a signed-in viewer to their own grid and clears peak-only', () => {
  state.user = { id: 'a' };
  show();
  expect(screen.getByText('2 available')).toBeTruthy();
  fireEvent.click(screen.getByRole('switch'));
  expect(screen.getByTestId('group-grid').dataset.peak).toBe('true');
  // Peak-only colors best blocks, not head counts, so the count ramp hides.
  expect(screen.queryByText('2 available')).toBeNull();

  choose('Mine');
  expect(screen.getByTestId('own-grid')).toBeTruthy();
  expect(
    screen
      .getByRole('button', { name: /Save changes/ })
      .hasAttribute('disabled')
  ).toBe(true);

  choose('Everyone');
  expect(screen.getByTestId('group-grid').dataset.peak).toBe('false');
});

it('locks the paint grid once the plan is finalized', () => {
  state.user = { id: 'a' };
  show('en', { id: 'p', dates: [], is_confirmed: true });
  expect(
    screen.getByRole('tab', { name: 'Mine' }).hasAttribute('disabled')
  ).toBe(true);
});

it('returns to the group view when the plan is finalized mid-edit', () => {
  state.user = { id: 'a' };
  const { refresh } = show();
  choose('Mine');
  expect(screen.getByTestId('own-grid')).toBeTruthy();

  refresh({ id: 'p', dates: [], is_confirmed: true });
  expect(screen.queryByTestId('own-grid')).toBeNull();
  expect(screen.getByTestId('group-grid')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /Save changes/ })).toBeNull();
});

it('falls back to the group view when the viewer signs out mid-edit', () => {
  state.user = { id: 'a' };
  const { refresh } = show();
  choose('Mine');
  expect(screen.getByTestId('own-grid')).toBeTruthy();

  state.user = null;
  refresh({ id: 'p', dates: [] });
  expect(screen.queryByTestId('own-grid')).toBeNull();
  choose('Mine');
  expect(state.setDisplayMode).toHaveBeenCalledWith('account-switcher');
});

it('does not open the account switcher while arrowing across the views', async () => {
  show();
  const everyone = screen.getByRole('tab', { name: 'Everyone' });
  everyone.focus();
  fireEvent.keyDown(everyone, { key: 'ArrowRight' });

  const mine = screen.getByRole('tab', { name: 'Mine' });
  await waitFor(() => expect(document.activeElement).toBe(mine));
  expect(everyone.getAttribute('aria-selected')).toBe('true');
  expect(state.setDisplayMode).not.toHaveBeenCalled();
});

it('labels the views in Vietnamese', () => {
  show('vi');
  expect(screen.getByRole('tab', { name: 'Mọi người' })).toBeTruthy();
  expect(screen.getByRole('tab', { name: 'Của tôi' })).toBeTruthy();
});
