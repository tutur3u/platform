// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';
import messages from '../../../../../../apps/meet/messages/en.json';
import vietnamese from '../../../../../../apps/meet/messages/vi.json';

const mocks = vi.hoisted(() => ({
  create: vi.fn(async () => ({
    meeting: { id: '10000000-0000-4000-8000-000000000001' },
  })),
  push: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api', () => ({
  createWorkspaceMeeting: mocks.create,
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/ws/meetings',
  useRouter: () => ({ push: mocks.push, refresh: vi.fn() }),
}));
vi.mock('../lib/meeting-code-input', () => ({ parseMeetingCode: () => null }));
vi.mock('@tuturuuu/ui/sonner', () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}));

import { MeetingEntry } from './meeting-entry';

const m = messages.meet.meetings;

function show(hostName?: string, locale: 'en' | 'vi' = 'en', canCreate = true) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <NextIntlClientProvider
        locale={locale}
        messages={locale === 'en' ? messages : vietnamese}
      >
        <MeetingEntry
          canCreate={canCreate}
          hostName={hostName}
          onCreated={vi.fn()}
          wsId="ws"
        />
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it('starts an instant meeting titled after the host', async () => {
  show('Minh Anh');
  fireEvent.click(screen.getByRole('button', { name: m.create }));
  await waitFor(() =>
    expect(mocks.create).toHaveBeenCalledWith(
      'ws',
      expect.objectContaining({ name: "Minh Anh's meeting" })
    )
  );
  expect(mocks.push).toHaveBeenCalled();
});

it('titles it in Vietnamese and falls back to untitled without a name', async () => {
  show('Gia Huy', 'vi');
  fireEvent.click(
    screen.getByRole('button', { name: vietnamese.meet.meetings.create })
  );
  await waitFor(() =>
    expect(mocks.create).toHaveBeenCalledWith(
      'ws',
      expect.objectContaining({ name: 'Cuộc họp của Gia Huy' })
    )
  );
  cleanup();
  vi.clearAllMocks();
  show('  ');
  fireEvent.click(screen.getByRole('button', { name: m.create }));
  await waitFor(() =>
    expect(mocks.create).toHaveBeenCalledWith(
      'ws',
      expect.objectContaining({ name: m.untitled })
    )
  );
});

it('keeps Schedule in the New meeting menu instead of a separate button', () => {
  show();
  expect(screen.queryByRole('button', { name: m.schedule_later })).toBeNull();
  const options = screen.getByRole('button', { name: m.create_options });
  expect(options.getAttribute('aria-haspopup')).toBe('menu');
  fireEvent.keyDown(options, { key: 'Enter' });
  const items = screen.getAllByRole('menuitem');
  expect(items.map((item) => item.textContent)).toEqual([m.schedule_later]);
  fireEvent.click(items[0]!);
  expect(screen.getByText(m.schedule_later_hint)).toBeTruthy();
  expect(screen.getByRole('button', { name: m.save })).toBeTruthy();
  expect(mocks.create).not.toHaveBeenCalled();
});

it('opens Schedule from the keyboard alone', async () => {
  show();
  const options = screen.getByRole('button', { name: m.create_options });
  options.focus();
  fireEvent.keyDown(options, { key: 'ArrowDown' });
  const item = await screen.findByRole('menuitem', { name: m.schedule_later });
  await waitFor(() => expect(document.activeElement).toBe(item));
  fireEvent.keyDown(item, { key: 'Enter' });
  expect(await screen.findByText(m.schedule_later_hint)).toBeTruthy();
  // Escape closes it and focus goes back to the chevron, not the page.
  fireEvent.keyDown(document.activeElement ?? document.body, {
    key: 'Escape',
  });
  await waitFor(() =>
    expect(screen.queryByText(m.schedule_later_hint)).toBeNull()
  );
  await waitFor(() => expect(document.activeElement).toBe(options));
});

it('labels the menu trigger in Vietnamese', () => {
  show(undefined, 'vi');
  expect(
    screen.getByRole('button', {
      name: vietnamese.meet.meetings.create_options,
    })
  ).toBeTruthy();
});

it('hides New meeting and Schedule from viewers who cannot create meetings', () => {
  show(undefined, 'en', false);
  expect(screen.queryByRole('button', { name: m.create })).toBeNull();
  expect(screen.queryByRole('button', { name: m.create_options })).toBeNull();
  expect(screen.queryByRole('button', { name: m.schedule_later })).toBeNull();
  expect(screen.getByRole('button', { name: m.join })).toBeTruthy();
});

it('submits the join dialog with Join and no explainer', () => {
  show();
  fireEvent.click(screen.getByRole('button', { name: m.join }));
  expect(screen.getByRole('button', { name: m.join_submit })).toBeTruthy();
  // "Join meeting" labels only the trigger; the dialog has no explainer line.
  expect(screen.getAllByText(m.join)).toHaveLength(1);
  expect(
    screen.queryByText('Use a Tuturuuu Meet link or meeting code.')
  ).toBeNull();
});
