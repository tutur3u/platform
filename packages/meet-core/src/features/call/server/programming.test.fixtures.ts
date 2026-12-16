import { beforeEach, vi } from 'vitest';
import type { createMeetingPlayground } from './programming';

const mocks = vi.hoisted(() => ({
  room: vi.fn(),
  create: vi.fn(),
  getPlayground: vi.fn(),
  openPlayground: vi.fn(),
  elevated: vi.fn(),
  metadata: vi.fn(),
  miraCode: vi.fn(),
  miraChoice: vi.fn(),
  readMiraChoice: vi.fn(),
  miraChat: vi.fn(),
  authority: vi.fn(),
  cloudflare: vi.fn(),
  ticket: vi.fn(),
  startCloud: vi.fn(),
  executeLegacy: vi.fn(),
  checkCloud: vi.fn(),
  pushAccess: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/education-core/education/programming-access', () => ({
  resolveProgrammingLearnerAccess: vi.fn(),
}));
vi.mock('@tuturuuu/education-core/education/programming-execution', () => ({
  enqueueProgrammingExecution: vi.fn(),
}));
vi.mock('@tuturuuu/education-core/education/programming-repository', () => ({
  createProgrammingRepository: vi.fn(),
}));
vi.mock('@tuturuuu/education-core/education/programming-service', () => ({
  getProgrammingProblem: vi.fn(),
}));
vi.mock('@tuturuuu/storage-core/playground-preview', () => ({
  playgroundPreviewResponse: vi.fn(),
}));
vi.mock('@tuturuuu/storage-core/playground-service', () => ({
  createPlayground: mocks.create,
  executePlayground: mocks.executeLegacy,
  getPlayground: mocks.getPlayground,
  getPlaygroundMetadata: mocks.metadata,
  getPlaygroundRun: vi.fn(),
  openPlayground: mocks.openPlayground,
}));
vi.mock('@tuturuuu/storage-core/programming-collaboration', () => ({
  programmingRoomTicket: mocks.ticket,
  pushProgrammingRoomAccess: mocks.pushAccess,
  requestProgrammingMiraCode: mocks.miraCode,
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: vi.fn(),
}));
vi.mock('@tuturuuu/utils/account-benefits-server', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('@tuturuuu/utils/account-benefits-server')
  >()),
  accountPrivateRpc: mocks.elevated,
}));
vi.mock('./room-service', () => ({ callRoomService: mocks.room }));
vi.mock('../lib/call-access', () => ({
  MeetCallAccessError: class extends Error {
    constructor(
      readonly status: number,
      message: string,
      readonly code?: string,
      readonly retryAfterSeconds?: number
    ) {
      super(message);
    }
  },
}));
vi.mock('@tuturuuu/storage-core/cloud-playground', () => ({
  CloudPlaygroundRefusal: class extends Error {
    readonly status: number;
    readonly code: string;
    readonly retryAfterSeconds?: number;
    // The real class is built from a service cause; tests also build a
    // refusal directly from its status, message, code and retry hint.
    constructor(
      cause: number | 'unavailable',
      message = 'The code runner is temporarily unavailable',
      code = 'PLAYGROUND_UNAVAILABLE',
      retryAfterSeconds: number | undefined = 30
    ) {
      super(message);
      this.status = cause === 'unavailable' ? 503 : cause;
      this.code = code;
      this.retryAfterSeconds = retryAfterSeconds;
    }
  },
  checkCloudPlayground: mocks.checkCloud,
  isCloudPlaygroundRun: vi.fn(() => false),
  readCloudPlayground: vi.fn(),
  startCloudPlayground: mocks.startCloud,
  stopCloudPlayground: vi.fn(),
  useCloudMeetPlayground: () =>
    process.env.MEET_PLAYGROUND_EXECUTION_PROVIDER === 'cloudflare',
}));

vi.mock('@opennextjs/cloudflare', () => ({
  getCloudflareContext: mocks.cloudflare,
}));
vi.mock('../../live-assistant/server/demo-authority', () => ({
  readMiraDemoAuthority: mocks.authority,
}));
vi.mock('../../live-assistant/server/private-consent', () => ({
  readPrivateMiraChoice: mocks.readMiraChoice,
  requirePrivateMiraChoice: mocks.miraChoice,
}));

vi.mock('./personal-chat-request', () => ({
  requestPersonalMeetChat: mocks.miraChat,
}));

export const access = {
  isHost: true,
  user: { id: 'actor' },
  meeting: { id: 'meeting', creator_id: 'actor' },
} as Parameters<typeof createMeetingPlayground>[0];
beforeEach(() => {
  vi.resetAllMocks();
  mocks.room.mockResolvedValue({ selection: null });
  mocks.elevated.mockResolvedValue(false);
  mocks.create.mockResolvedValue({ id: 'project' });
  // Opening reads the same project; tests assert which entry point ran.
  mocks.openPlayground.mockImplementation((...args: [string, string]) =>
    mocks.getPlayground(...args)
  );
});

export { mocks };
