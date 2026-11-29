// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import { InternalApiError } from '@tuturuuu/internal-api/client';
import type { MeetEventRoom } from '@tuturuuu/internal-api/infrastructure/meet-event-rooms';
import { NextIntlClientProvider } from 'next-intl';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../../../../../../../messages/en.json';

const api = vi.hoisted(() => ({ list: vi.fn(), get: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock(
  '@tuturuuu/internal-api/infrastructure/meet-event-rooms',
  async (original) => ({
    ...(await original<
      typeof import('@tuturuuu/internal-api/infrastructure/meet-event-rooms')
    >()),
    listMeetEventRooms: api.list,
    getMeetEventRoom: api.get,
  })
);

import { EventRoomDetailClient } from './event-room-detail-client';
import { EventRoomsClient } from './event-rooms-client';

const copy = en['meet-event-rooms'];
const room: MeetEventRoom = {
  id: 'room-1',
  slug: 'edufest-meet',
  title: 'EduFest main stage',
  hosts: [{ userId: 'u1', displayName: 'An Nguyen', email: null }],
  accessMode: 'link',
  allowlist: [],
  waitingRoom: false,
  recording: true,
  transcription: true,
  mira: false,
  defaultActivities: ['polls'],
  pinnedQr: true,
  capacity: 500,
  joinsEnabled: true,
  archivedAt: null,
  shortUrl: 'https://ttr.gg/edufest-meet',
  joinUrl: 'https://tuturuuu.com/meet/e/edufest-meet',
  createdAt: '2026-11-01T00:00:00Z',
  updatedAt: '2026-11-01T00:00:00Z',
};

function show(ui: React.ReactNode) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <NextIntlClientProvider locale="en" messages={en}>
        {ui}
      </NextIntlClientProvider>
    </QueryClientProvider>
  );
}

describe('Event rooms admin', () => {
  beforeEach(() => vi.clearAllMocks());

  it('lists rooms with status, capacity and hosts', async () => {
    api.list.mockResolvedValue({ rooms: [room] });
    show(<EventRoomsClient baseHref="/internal/meet/event-rooms" />);
    expect(
      await screen.findByRole('link', { name: 'EduFest main stage' })
    ).toHaveAttribute('href', '/internal/meet/event-rooms/room-1');
    const table = within(screen.getByRole('table'));
    expect(table.getByText(copy.status_active)).toBeInTheDocument();
    expect(table.getByText('500')).toBeInTheDocument();
    expect(table.getByText('An Nguyen')).toBeInTheDocument();
    expect(api.list).toHaveBeenCalledWith({ q: '', status: 'active' });
  });

  it('shows the access-denied state and no rooms when the API refuses', async () => {
    api.list.mockRejectedValue(new InternalApiError('Forbidden', 403));
    show(<EventRoomsClient baseHref="/internal/meet/event-rooms" />);
    expect(await screen.findByText(copy.forbidden_title)).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(api.list).toHaveBeenCalledTimes(1);
  });

  it('shows the access-denied state on the detail view', async () => {
    api.get.mockRejectedValue(new InternalApiError('Unauthorized', 401));
    show(
      <EventRoomDetailClient
        roomId="room-1"
        listHref="/internal/meet/event-rooms"
      />
    );
    expect(await screen.findByText(copy.forbidden_title)).toBeInTheDocument();
    expect(screen.queryByTestId('event-room-qr')).not.toBeInTheDocument();
  });

  it('shows both links and a QR of the short link on the detail view', async () => {
    api.get.mockResolvedValue({ room });
    show(
      <EventRoomDetailClient
        roomId="room-1"
        listHref="/internal/meet/event-rooms"
      />
    );
    expect(await screen.findByTestId('event-room-qr')).toHaveAttribute(
      'data-value',
      room.shortUrl
    );
    expect(
      screen.getByText(room.joinUrl, { selector: 'code' })
    ).toBeInTheDocument();
    expect(
      screen.getByText(room.shortUrl as string, { selector: 'code' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('switch', { name: copy.joins_enabled })
    ).toBeChecked();
  });
});
