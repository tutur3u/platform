import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  scenario: vi.fn(),
  user: vi.fn(),
}));
vi.mock('next/server', () => ({ connection: vi.fn() }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('not-found');
  },
}));
vi.mock('next/link', () => ({ default: () => null }));
vi.mock('next-intl/server', () => ({
  getTranslations: async () => (key: string) => key,
}));
vi.mock('@/features/studio/actions', () => ({ saveObservation: vi.fn() }));
vi.mock('@tuturuuu/meet-core/parley/authorization', () => ({
  requireParleyUser: mocks.user,
}));
vi.mock('@tuturuuu/meet-core/parley/database', () => ({
  parleyDatabase: vi.fn(),
}));
vi.mock('@tuturuuu/meet-core/parley/repository', () => ({
  getSessionScenario: mocks.scenario,
}));
vi.mock('@tuturuuu/meet-core/routes/[locale]/r/[code]/page', () => ({
  default: () => null,
}));
vi.mock(
  '@tuturuuu/meet-core/features/call/components/room-unavailable',
  () => ({
    RoomUnavailable: () => null,
  })
);
vi.mock('@tuturuuu/meet-core/features/call/lib/call-access', () => ({
  getMeetCallAccess: mocks.access,
  MeetCallAccessError: class extends Error {
    constructor(
      public status: number,
      message: string
    ) {
      super(message);
    }
  },
}));

import { RoomUnavailable } from '@tuturuuu/meet-core/features/call/components/room-unavailable';
import { MeetCallAccessError } from '@tuturuuu/meet-core/features/call/lib/call-access';
import { encodeRoomCode } from '@tuturuuu/meet-core/features/call/lib/room-code';
import Session from './page';

const id = '00000000-0000-4000-8000-000000000001';
const code = encodeRoomCode(id);
const open = (locale = 'en') =>
  Session({
    params: Promise.resolve({ code, locale }),
    searchParams: Promise.resolve({}),
  });

beforeEach(() => {
  vi.resetAllMocks();
  mocks.user.mockResolvedValue({ id: 'user' });
  mocks.access.mockResolvedValue({ isHost: false });
  mocks.scenario.mockResolvedValue({
    title: 'Supplier negotiation',
    briefing: 'Agree on a date.',
  });
});

it('INV-09: an access outage renders the sanitized unavailable page', async () => {
  mocks.access.mockRejectedValue(new MeetCallAccessError(503, 'unavailable'));
  const result = await open('vi');
  expect(result.type).toBe(RoomUnavailable);
  expect(result.props).toEqual({ returnTo: `/vi/r/${code}` });
  expect(mocks.scenario).not.toHaveBeenCalled();
});

it('INV-09: a scenario lookup outage renders the same page without the title', async () => {
  mocks.scenario.mockRejectedValue(new Error('Scenario session unavailable'));
  const result = await open();
  expect(result.type).toBe(RoomUnavailable);
  expect(JSON.stringify(result.props)).not.toContain('Supplier');
});

it('keeps an access refusal as a refusal', async () => {
  mocks.access.mockRejectedValue(new MeetCallAccessError(403, 'refused'));
  await expect(open()).rejects.toMatchObject({ status: 403 });
});
