// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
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
  id: '0b7c2f7e-6d3c-4d55-8a41-8d6f1c1f4a10',
  wsId: 'a65cebd7-3a8c-4883-a3d9-82f9703d652f',
  slug: 'edufest-meet',
  meetingId: '8d7f2a52-41f4-4c4f-9e5a-1d4f3b6c2a10',
  shortSlug: 'edufest-meet',
  shortUrl: 'https://ttr.gg/edufest-meet',
  joinUrl: 'https://tuturuuu.com/meet/e/edufest-meet',
  title: 'EduFest main stage',
  hostIds: ['1b4e28ba-2fa1-11d2-883f-0016d3cca427'],
  coHostIds: [],
  accessMode: 'signed_in',
  allowlistUserIds: [],
  waitingRoom: true,
  recording: false,
  transcription: false,
  mira: false,
  pinnedQr: false,
  defaultActivities: ['polls'],
  capacity: 80,
  enabled: true,
  archivedAt: null,
  createdAt: '2026-11-01T00:00:00Z',
  updatedAt: '2026-11-01T00:00:00Z',
  createdBy: '1b4e28ba-2fa1-11d2-883f-0016d3cca427',
  updatedBy: '1b4e28ba-2fa1-11d2-883f-0016d3cca427',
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

  it('lists rooms by slug with status, capacity and host count', async () => {
    api.list.mockResolvedValue({ rooms: [room], nextCursor: null });
    show(<EventRoomsClient baseHref="/internal/meet/event-rooms" />);
    expect(
      await screen.findByRole('link', { name: 'EduFest main stage' })
    ).toHaveAttribute('href', '/internal/meet/event-rooms/edufest-meet');
    const table = within(screen.getByRole('table'));
    expect(table.getByText(copy.status_active)).toBeInTheDocument();
    expect(table.getByText('80')).toBeInTheDocument();
    expect(table.getByText('1 host')).toBeInTheDocument();
    expect(api.list).toHaveBeenCalledWith({ after: null });
    expect(
      screen.queryByRole('button', { name: copy.load_more })
    ).not.toBeInTheDocument();
  });

  it('loads the next page from the cursor', async () => {
    const next = {
      ...room,
      id: 'f47ac10b-58cc-4372-a567-0e02b2c3d479',
      slug: 'workshop-4',
      title: 'Workshop 4',
    };
    api.list
      .mockResolvedValueOnce({ rooms: [room], nextCursor: room.id })
      .mockResolvedValueOnce({ rooms: [next], nextCursor: null });
    show(<EventRoomsClient baseHref="/internal/meet/event-rooms" />);
    fireEvent.click(
      await screen.findByRole('button', { name: copy.load_more })
    );
    expect(
      await screen.findByRole('link', { name: 'Workshop 4' })
    ).toBeInTheDocument();
    expect(api.list).toHaveBeenLastCalledWith({ after: room.id });
  });

  it('asks for multi-factor verification when the API requires it', async () => {
    api.list.mockRejectedValue(new InternalApiError('mfa_required', 403));
    show(<EventRoomsClient baseHref="/internal/meet/event-rooms" />);
    expect(await screen.findByText(copy.mfa_title)).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });

  it('shows the access-denied state and no rooms when the API refuses', async () => {
    api.list.mockRejectedValue(new InternalApiError('forbidden', 403));
    show(<EventRoomsClient baseHref="/internal/meet/event-rooms" />);
    expect(await screen.findByText(copy.forbidden_title)).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(api.list).toHaveBeenCalledTimes(1);
  });

  it('shows the access-denied state on the detail view', async () => {
    api.get.mockRejectedValue(new InternalApiError('unauthorized', 401));
    show(
      <EventRoomDetailClient
        slug="edufest-meet"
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
        slug="edufest-meet"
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
      screen.getByText(room.shortUrl, { selector: 'code' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('switch', { name: copy.joins_enabled })
    ).toBeChecked();
    expect(api.get).toHaveBeenCalledWith('edufest-meet');
  });
});
