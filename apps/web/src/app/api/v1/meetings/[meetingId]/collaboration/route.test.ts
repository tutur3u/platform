import { NextRequest, NextResponse } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  capturedOptions: undefined as unknown,
  connection: vi.fn(),
  createMeetingPlayground: vi.fn(),
  executeMeetingPlayground: vi.fn(),
  getMeetCallAccessForUser: vi.fn(),
  joinMeetingDocument: vi.fn(),
  joinMeetingProgramming: vi.fn(),
  readMeetingPlaygroundRun: vi.fn(),
  readMeetingProgrammingTest: vi.fn(),
  setMeetingProgramming: vi.fn(),
  signedIn: true,
  testMeetingProgramming: vi.fn(),
  user: { id: '22222222-2222-4222-8222-222222222222' },
}));

vi.mock('next/server', async (original) => ({
  ...(await original<typeof import('next/server')>()),
  connection: mocks.connection,
}));

vi.mock('@/lib/api-auth', () => ({
  withSessionAuth: (
    handler: (
      request: NextRequest,
      context: { user: { id: string } },
      params: { meetingId: string }
    ) => Promise<Response>,
    options?: unknown
  ) => {
    mocks.capturedOptions = options;
    return async (
      request: NextRequest,
      routeContext: { params: Promise<{ meetingId: string }> }
    ) => {
      if (!mocks.signedIn) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
      }
      const maxPayloadSize = (
        options as { maxPayloadSize?: number } | undefined
      )?.maxPayloadSize;
      if (maxPayloadSize && request.method !== 'GET') {
        const raw = await request.clone().text();
        if (new TextEncoder().encode(raw).length > maxPayloadSize) {
          return NextResponse.json(
            { error: 'Payload Too Large' },
            { status: 413 }
          );
        }
      }
      return handler(request, { user: mocks.user }, await routeContext.params);
    };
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
  return {
    MeetCallAccessError,
    getMeetCallAccessForUser: mocks.getMeetCallAccessForUser,
  };
});

vi.mock('@tuturuuu/meet-core/features/call/server/documents', () => ({
  joinMeetingDocument: mocks.joinMeetingDocument,
}));

vi.mock('@tuturuuu/meet-core/features/call/server/programming', () => ({
  createMeetingPlayground: mocks.createMeetingPlayground,
  executeMeetingPlayground: mocks.executeMeetingPlayground,
  joinMeetingProgramming: mocks.joinMeetingProgramming,
  readMeetingPlaygroundRun: mocks.readMeetingPlaygroundRun,
  readMeetingProgrammingTest: mocks.readMeetingProgrammingTest,
  setMeetingProgramming: mocks.setMeetingProgramming,
  testMeetingProgramming: mocks.testMeetingProgramming,
}));

import { MeetCallAccessError } from '@tuturuuu/meet-core/features/call/lib/call-access';
import { GET, POST } from './route';

const MEETING_ID = '33333333-3333-4333-8333-333333333333';
const OTHER_WS_ID = '99999999-9999-4999-8999-999999999999';
const RUN_ID = '44444444-4444-4444-8444-444444444444';

const routeCtx = { params: Promise.resolve({ meetingId: MEETING_ID }) };

function makeGet(query: string) {
  return new NextRequest(
    `https://tuturuuu.com/api/v1/meetings/${MEETING_ID}/collaboration${query}`,
    { method: 'GET' }
  );
}

function makePost(body: string) {
  return new NextRequest(
    `https://tuturuuu.com/api/v1/meetings/${MEETING_ID}/collaboration`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
    }
  );
}

describe('Meeting collaboration route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.signedIn = true;
    mocks.getMeetCallAccessForUser.mockResolvedValue({
      meetingId: MEETING_ID,
      wsId: OTHER_WS_ID,
      userId: mocks.user.id,
      role: 'host',
    });
    mocks.joinMeetingDocument.mockResolvedValue({
      documentId: 'doc-1',
      token: 'doc-token',
    });
    mocks.readMeetingPlaygroundRun.mockResolvedValue({
      runId: RUN_ID,
      status: 'completed',
    });
    mocks.executeMeetingPlayground.mockResolvedValue({
      runId: RUN_ID,
      queued: true,
    });
  });

  it('enforces 401 signed-out and 403/404 non-member/unauthorized access without invoking collaboration handlers', async () => {
    expect(mocks.capturedOptions).toEqual({
      allowAppSessionAuth: { targetApp: 'meet' },
      maxPayloadSize: 3_000_000,
    });

    mocks.signedIn = false;
    expect((await GET(makeGet('?action=document'), routeCtx)).status).toBe(401);
    expect(
      (await POST(makePost(JSON.stringify({ action: 'run' })), routeCtx)).status
    ).toBe(401);

    mocks.signedIn = true;
    mocks.getMeetCallAccessForUser.mockRejectedValueOnce(
      new MeetCallAccessError(403, 'Not a workspace member', 'forbidden')
    );
    const forbidden = await GET(makeGet('?action=document'), routeCtx);
    expect(forbidden.status).toBe(403);
    expect(forbidden.headers.get('cache-control')).toBe('private, no-store');
    expect(await forbidden.json()).toEqual({
      error: 'Collaboration action unavailable',
      code: 'forbidden',
    });

    mocks.getMeetCallAccessForUser.mockRejectedValueOnce(
      new MeetCallAccessError(404, 'Meeting not found', 'not_found')
    );
    const crossWs = await POST(
      makePost(JSON.stringify({ action: 'run', payload: { code: '1+1' } })),
      routeCtx
    );
    expect(crossWs.status).toBe(404);
    expect(await crossWs.json()).toEqual({
      error: 'Collaboration action unavailable',
      code: 'not_found',
    });

    expect(mocks.joinMeetingDocument).not.toHaveBeenCalled();
    expect(mocks.executeMeetingPlayground).not.toHaveBeenCalled();
  });

  it('validates query params, malformed JSON, oversized body, invalid actions, and unexpected fields', async () => {
    // Unknown query parameter rejected by strict GETQuery
    const extraQuery = await GET(
      makeGet('?action=document&wsId=spoofed'),
      routeCtx
    );
    expect(extraQuery.status).toBe(400);

    // Malformed GUID id on run read
    const badId = await GET(makeGet('?action=run&id=not-a-guid'), routeCtx);
    expect(badId.status).toBe(400);

    // Write action sent to GET rejected with 400
    const writeOnGet = await GET(makeGet('?action=create'), routeCtx);
    expect(writeOnGet.status).toBe(400);

    // Malformed JSON on POST returns 400 (never 503)
    const malformedJson = await POST(makePost('{broken'), routeCtx);
    expect(malformedJson.status).toBe(400);
    expect(await malformedJson.json()).toEqual({
      error: 'Collaboration action unavailable',
    });

    // Unexpected field on POST rejected by strict schema
    const extraBodyField = await POST(
      makePost(JSON.stringify({ action: 'run', wsId: OTHER_WS_ID })),
      routeCtx
    );
    expect(extraBodyField.status).toBe(400);

    // Read-only action sent to POST rejected with 400
    const readOnPost = await POST(
      makePost(JSON.stringify({ action: 'document' })),
      routeCtx
    );
    expect(readOnPost.status).toBe(400);

    // Oversized body (> 3_000_000 bytes) rejected with 413
    const oversized = await POST(
      makePost(
        JSON.stringify({ action: 'run', payload: 'x'.repeat(3_000_100) })
      ),
      routeCtx
    );
    expect(oversized.status).toBe(413);

    expect(mocks.joinMeetingDocument).not.toHaveBeenCalled();
    expect(mocks.executeMeetingPlayground).not.toHaveBeenCalled();
  });

  it('masks internal service exceptions without leaking details in error bodies', async () => {
    mocks.joinMeetingDocument.mockRejectedValueOnce(
      new Error('internal worker token secret_xyz leaked')
    );

    const res = await GET(makeGet('?action=document'), routeCtx);
    expect(res.status).toBe(503);
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    const body = await res.json();
    expect(body).toEqual({ error: 'Collaboration action unavailable' });
    expect(JSON.stringify(body)).not.toContain('secret_xyz');
  });

  it('returns exact response shapes and binds all GET/POST actions to verified meeting access', async () => {
    const docRes = await GET(makeGet('?action=document'), routeCtx);
    expect(docRes.status).toBe(200);
    expect(docRes.headers.get('cache-control')).toBe('private, no-store');
    expect(mocks.connection).toHaveBeenCalledTimes(1);
    expect(await docRes.json()).toEqual({
      documentId: 'doc-1',
      token: 'doc-token',
    });
    expect(mocks.getMeetCallAccessForUser).toHaveBeenCalledWith(
      MEETING_ID,
      'Participant',
      mocks.user
    );

    const runGetRes = await GET(makeGet(`?action=run&id=${RUN_ID}`), routeCtx);
    expect(runGetRes.status).toBe(200);
    expect(await runGetRes.json()).toEqual({
      runId: RUN_ID,
      status: 'completed',
    });
    expect(mocks.readMeetingPlaygroundRun).toHaveBeenCalledWith(
      expect.objectContaining({ meetingId: MEETING_ID, wsId: OTHER_WS_ID }),
      RUN_ID
    );

    const runPostRes = await POST(
      makePost(JSON.stringify({ action: 'run', payload: { language: 'ts' } })),
      routeCtx
    );
    expect(runPostRes.status).toBe(200);
    expect(runPostRes.headers.get('cache-control')).toBe('private, no-store');
    expect(await runPostRes.json()).toEqual({
      runId: RUN_ID,
      queued: true,
    });
    expect(mocks.executeMeetingPlayground).toHaveBeenCalledWith(
      expect.objectContaining({ meetingId: MEETING_ID, wsId: OTHER_WS_ID }),
      { language: 'ts' }
    );
  });
});
