import { channelTicketSchema } from '@tuturuuu/realtime/channels';
import { verifyRealtimePayload } from '@tuturuuu/realtime/core/token';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  joinMeetingDocument,
  meetingDocumentAccess,
  readMeetingDocumentsForViewer,
} from './documents';
import type { SignedInMeetCallAccess } from './room-service';

const backend = vi.hoisted(() => {
  class MeetRoomServiceError extends Error {
    constructor(
      readonly status: number,
      readonly action: string
    ) {
      super('room refused');
    }
  }
  return { rpc: vi.fn(), room: vi.fn(), MeetRoomServiceError };
});
vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/utils/account-benefits-server', () => ({
  accountPrivateRpc: backend.rpc,
  AccountServiceError: class extends Error {},
}));
vi.mock('../lib/call-access', () => ({
  MeetCallAccessError: class extends Error {
    constructor(
      readonly status: number,
      message: string
    ) {
      super(message);
    }
  },
}));
vi.mock('./room-service', () => ({
  callRoomService: backend.room,
  MeetRoomServiceError: backend.MeetRoomServiceError,
}));

const SECRET = 'documents-access-fixture-secret';
const MEETING = '20000000-0000-4000-8000-000000000001';
const access = (outsider: boolean) =>
  ({
    user: { id: '10000000-0000-4000-8000-000000000002' },
    meeting: {
      id: MEETING,
      ws_id: '30000000-0000-4000-8000-000000000001',
      creator_id: '10000000-0000-4000-8000-000000000001',
    },
    isHost: false,
    admission: outsider ? 'lobby' : 'open',
    canReadWorkspace: !outsider,
    displayName: 'Person',
  }) as unknown as SignedInMeetCallAccess;
const documents = { tabs: [], mira: null, edits: [] };

function roomAnswers(answer: unknown) {
  backend.room.mockImplementation(async (_access, command) => {
    if (command.action !== 'documents.access')
      return command.action === 'programming.read' ? {} : documents;
    if (answer instanceof Error) throw answer;
    return answer;
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv('MEET_REALTIME_TOKEN_SECRET', SECRET);
  backend.rpc.mockResolvedValue({
    documentId: '40000000-0000-4000-8000-000000000001',
    revision: 1,
    state: [],
  });
});
afterEach(() => vi.unstubAllEnvs());

describe('meeting document access', () => {
  it('mints a read-only ticket when the room says view', async () => {
    roomAnswers({ access: 'view' });
    const joined = await joinMeetingDocument(access(false));
    expect(joined.role).toBe('viewer');
    expect(
      channelTicketSchema.parse(verifyRealtimePayload(joined.token, SECRET))
        .role
    ).toBe('viewer');
    expect(await readMeetingDocumentsForViewer(access(false))).toMatchObject({
      access: 'view',
    });
  });

  it('mints an editor ticket when the room says edit', async () => {
    roomAnswers({ access: 'edit' });
    const joined = await joinMeetingDocument(access(false));
    expect(joined.role).toBe('editor');
    expect(
      channelTicketSchema.parse(verifyRealtimePayload(joined.token, SECRET))
        .role
    ).toBe('editor');
  });

  it('lets only the host and workspace members edit when the room predates the command', async () => {
    roomAnswers(new backend.MeetRoomServiceError(400, 'documents.access'));
    expect(await meetingDocumentAccess(access(true))).toBe('view');
    expect(await meetingDocumentAccess(access(false))).toBe('edit');
    expect(await meetingDocumentAccess({ ...access(true), isHost: true })).toBe(
      'edit'
    );
    // Workspace guests and open event-room participants are admitted openly
    // without workspace read access.
    expect(
      await meetingDocumentAccess({
        ...access(false),
        canReadWorkspace: false,
      })
    ).toBe('view');
    expect((await joinMeetingDocument(access(true))).role).toBe('viewer');
  });

  it('reads only on an unexpected room answer', async () => {
    for (const answer of [{ access: 'owner' }, {}]) {
      roomAnswers(answer);
      expect(await meetingDocumentAccess(access(false))).toBe('view');
      expect((await joinMeetingDocument(access(false))).role).toBe('viewer');
    }
  });

  it('fails closed on other room errors', async () => {
    roomAnswers(new backend.MeetRoomServiceError(403, 'documents.access'));
    await expect(meetingDocumentAccess(access(false))).rejects.toMatchObject({
      status: 403,
    });
    await expect(joinMeetingDocument(access(false))).rejects.toMatchObject({
      status: 403,
    });
  });
});
