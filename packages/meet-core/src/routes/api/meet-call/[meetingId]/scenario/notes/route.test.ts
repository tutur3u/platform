import { beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({
  enabled: true,
  access: {
    user: { id: '9b5c036d-d38d-4c12-b8e8-2e0b2b4a2691' },
    meeting: { id: '5e5217de-9bb3-4e20-8d99-526ad3e7e34f' },
    isHost: true,
    scenarioRoom: true,
  },
  hasParleyAccess: vi.fn(),
  readScenarioFacilitatorOwnership: vi.fn(),
  getFacilitatorNotes: vi.fn(),
  createFacilitatorNote: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/server', () => ({ connection: async () => undefined }));
vi.mock('@tuturuuu/realtime/meet', () => ({
  get MEET_LIVE_PARLEY_ENABLED() {
    return f.enabled;
  },
}));
vi.mock('@tuturuuu/meet-core/features/call/lib/call-access', () => {
  class MeetCallAccessError extends Error {
    constructor(
      public status: number,
      message: string,
      public code?: string
    ) {
      super(message);
    }
  }
  return { MeetCallAccessError };
});
vi.mock('@tuturuuu/meet-core/features/call/server/room-service', () => ({
  roomRoute: async (
    request: Request,
    _meetingId: string,
    work: (access: typeof f.access) => Promise<unknown>
  ) => {
    try {
      if (
        request.method !== 'GET' &&
        request.headers.get('origin') !== new URL(request.url).origin
      ) {
        return Response.json({ error: 'Invalid origin' }, { status: 403 });
      }
      const result = await work(f.access);
      const response =
        result instanceof Response ? result : Response.json(result);
      response.headers.set('Cache-Control', 'private, no-store');
      return response;
    } catch (error) {
      const problem = error as { status?: number; message?: string };
      return Response.json(
        { error: problem.message },
        {
          status: problem.status ?? 500,
          headers: { 'Cache-Control': 'private, no-store' },
        }
      );
    }
  },
}));
vi.mock('@tuturuuu/meet-core/parley-access', () => ({
  hasParleyAccess: f.hasParleyAccess,
}));
vi.mock('@tuturuuu/meet-core/scenario/session', () => ({
  readScenarioFacilitatorOwnership: f.readScenarioFacilitatorOwnership,
}));
vi.mock('@tuturuuu/meet-core/parley/repository', () => ({
  getFacilitatorNotes: f.getFacilitatorNotes,
  createFacilitatorNote: f.createFacilitatorNote,
}));

import { GET, POST } from './route';

const MEETING_ID = '5e5217de-9bb3-4e20-8d99-526ad3e7e34f';
const USER_ID = '9b5c036d-d38d-4c12-b8e8-2e0b2b4a2691';

const getNotes = (query = '') =>
  GET(
    new Request(
      `https://meet.test/api/meet-call/${MEETING_ID}/scenario/notes${query}`
    ),
    { params: Promise.resolve({ meetingId: MEETING_ID }) }
  );

const postNote = (body: unknown, origin = 'https://meet.test') =>
  POST(
    new Request(
      `https://meet.test/api/meet-call/${MEETING_ID}/scenario/notes`,
      {
        method: 'POST',
        headers: { origin, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }
    ),
    { params: Promise.resolve({ meetingId: MEETING_ID }) }
  );

describe('/api/meet-call/[meetingId]/scenario/notes (INV-22)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    f.enabled = true;
    f.access = {
      user: { id: USER_ID },
      meeting: { id: MEETING_ID },
      isHost: true,
      scenarioRoom: true,
    };
    f.hasParleyAccess.mockResolvedValue(true);
    f.readScenarioFacilitatorOwnership.mockResolvedValue({
      exists: true,
      isFacilitator: true,
    });
    f.getFacilitatorNotes.mockResolvedValue({
      notes: [
        {
          id: 'n1',
          kind: 'observation',
          content: 'Observed pause',
          created_at: '2026-12-07T00:00:00Z',
        },
      ],
      total: 1,
      decisions: 0,
      hasMore: false,
    });
    f.createFacilitatorNote.mockResolvedValue({
      id: 'n2',
      kind: 'decision',
      content: 'Agreed to escalate',
      created_at: '2026-12-07T00:01:00Z',
    });
  });

  it('allows the facilitator to read and create notes with private, no-store headers', async () => {
    const listRes = await getNotes('?page=0&kind=observation');
    expect(listRes.status).toBe(200);
    expect(listRes.headers.get('cache-control')).toBe('private, no-store');
    expect(f.getFacilitatorNotes).toHaveBeenCalledWith(
      MEETING_ID,
      USER_ID,
      0,
      'observation'
    );

    const createRes = await postNote({
      kind: 'decision',
      content: 'Agreed to escalate',
    });
    expect(createRes.status).toBe(201);
    expect(createRes.headers.get('cache-control')).toBe('private, no-store');
    expect(await createRes.json()).toMatchObject({
      note: { id: 'n2', kind: 'decision' },
    });
  });

  it('refuses co-hosts, attendees, non-owners, and cross-origin POST with 403', async () => {
    f.access.isHost = false;
    expect((await getNotes()).status).toBe(403);
    expect(
      (await postNote({ kind: 'observation', content: 'Co-host attempt' }))
        .status
    ).toBe(403);

    f.access.isHost = true;
    f.readScenarioFacilitatorOwnership.mockResolvedValueOnce({
      exists: true,
      isFacilitator: false,
    });
    expect((await getNotes()).status).toBe(403);

    expect(
      (
        await postNote(
          { kind: 'observation', content: 'Bad origin' },
          'https://evil.test'
        )
      ).status
    ).toBe(403);
  });

  it('validates content <= 8000 chars and kind enum, and fails closed 503 on outages', async () => {
    expect(
      (await postNote({ kind: 'observation', content: 'x'.repeat(8001) }))
        .status
    ).toBe(400);
    expect((await postNote({ kind: 'other', content: 'Hello' })).status).toBe(
      400
    );
    expect((await getNotes('?kind=bogus')).status).toBe(400);

    f.hasParleyAccess.mockRejectedValueOnce(new Error('auth outage'));
    expect((await getNotes()).status).toBe(503);

    f.readScenarioFacilitatorOwnership.mockResolvedValueOnce({
      exists: false,
      isFacilitator: false,
    });
    expect((await getNotes()).status).toBe(404);
  });
});
