import { beforeEach, describe, expect, it, vi } from 'vitest';

const f = vi.hoisted(() => ({
  options: [] as unknown[],
  access: { user: { id: '9b5c036d-d38d-4c12-b8e8-2e0b2b4a2691' } },
  server: {
    changeMeetingProgrammingAccess: vi.fn(),
    checkMeetingProgramming: vi.fn(),
    createMeetingPlayground: vi.fn(),
    ensureMeetingProgramming: vi.fn(),
    executeMeetingPlayground: vi.fn(),
    joinMeetingProgramming: vi.fn(),
    readMeetingPlaygroundRun: vi.fn(),
    readMeetingProgrammingTest: vi.fn(),
    requestMeetingProgrammingEdit: vi.fn(),
    setMeetingProgramming: vi.fn(),
    testMeetingProgramming: vi.fn(),
  },
  changeMira: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/server', () => ({ connection: async () => undefined }));
vi.mock('@tuturuuu/meet-core/features/call/server/programming', () => f.server);
vi.mock('@tuturuuu/meet-core/features/call/server/room-service', () => ({
  roomRoute: async (
    _request: Request,
    _meetingId: string,
    work: (access: typeof f.access) => Promise<unknown>,
    options?: unknown
  ) => {
    f.options.push(options);
    return Response.json((await work(f.access)) ?? null);
  },
}));
vi.mock('../../../../../features/call/server/ai-data-consent', () => ({
  requireMeetAiDataConsent: vi.fn(),
}));
vi.mock('../../../../../features/call/server/personal-chat-body', () => ({
  readPersonalChatBody: async () => ({ action: 'hint' }),
}));
vi.mock('../../../../../features/call/server/programming-mira', () => ({
  changeMeetingProgrammingMira: f.changeMira,
  readMeetingProgrammingMira: vi.fn(),
}));

const { POST } = await import('./route');
const meetingId = '5e5217de-9bb3-4e20-8d99-526ad3e7e34f';

function post(query: string) {
  return POST(
    new Request(
      `https://tuturuuu.com/meet/api/meet-call/${meetingId}/programming?${query}`,
      { method: 'POST', body: '{}' }
    ),
    { params: Promise.resolve({ meetingId }) }
  );
}

describe('meet-call programming POST', () => {
  beforeEach(() => {
    f.options = [];
    vi.clearAllMocks();
  });

  it('answers Mira actions with an AI refusal', async () => {
    await post('mira');
    expect(f.changeMira).toHaveBeenCalledOnce();
    expect(f.options).toEqual([{ aiRefusals: true }]);
  });

  it.each([
    ['ensure', 'ensureMeetingProgramming'],
    ['create', 'createMeetingPlayground'],
    ['run', 'executeMeetingPlayground'],
    ['check', 'checkMeetingProgramming'],
    ['checkpoint&mira', 'joinMeetingProgramming'],
  ] as const)('keeps the refusal code for ?%s', async (query, handler) => {
    await post(query);
    expect(f.server[handler]).toHaveBeenCalledOnce();
    expect(f.changeMira).not.toHaveBeenCalled();
    expect(f.options).toEqual([undefined]);
  });
});
