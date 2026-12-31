// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ update: vi.fn() }));

vi.mock('../../shared', async (importOriginal) => {
  const query: Record<string, any> = {
    eq: () => query,
    maybeSingle: async () => ({ data: null, error: null }),
    select: () => query,
    update: mocks.update.mockImplementation(() => query),
  };
  return {
    ...(await importOriginal<typeof import('../../shared')>()),
    resolveTopicAnnouncementsAccess: vi.fn(async () => ({
      context: {
        actorUserId: 'user-1',
        normalizedWsId: 'ws-1',
        sbAdmin: { from: () => query },
      },
    })),
  };
});

vi.mock('../../email', () => ({ getContactVerificationStatuses: vi.fn() }));

const { PATCH } = await import('./route');

beforeEach(() => mocks.update.mockClear());

describe('topic announcement contact update', () => {
  it('writes only the fields the request names', async () => {
    await PATCH(
      new Request('http://localhost/topic-announcements/contacts/contact-1', {
        body: JSON.stringify({ name: 'Renamed' }),
        method: 'PATCH',
      }),
      { params: Promise.resolve({ contactId: 'contact-1', wsId: 'ws-1' }) }
    );

    expect(mocks.update).toHaveBeenCalledExactlyOnceWith({
      name: 'Renamed',
      updated_by: 'user-1',
    });
  });
});
