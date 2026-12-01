import {
  APP_SESSION_COOKIE_NAME,
  createAppSessionToken,
} from '@tuturuuu/auth/app-session';
import {
  type CliDriveStorageOperation,
  createCliAppSession,
  createCliDriveSessionToken,
} from '@tuturuuu/auth/cli-session';
import { WorkspaceStorageError } from '@tuturuuu/storage-core/workspace-storage-provider';
import { afterEach, beforeEach, vi } from 'vitest';
import { MOBILE_CLIENT_HEADER } from '@/lib/auth/mobile-client-credential';
import { issueDriveUploadIntent } from './drive-upload-intent';
import { POST as finalizeUpload } from './finalize-upload/route';
import { POST as createUploadUrl } from './upload-url/route';

const mocks = vi.hoisted(() => ({
  canAccessFinance: vi.fn(),
  createAdminClient: vi.fn(),
  createClient: vi.fn(),
  getPermissions: vi.fn(),
  headObject: vi.fn(),
  intentStore: vi.fn(),
  incrementLegacyCounter: vi.fn(),
  legacyCounterStore: vi.fn(),
  normalizeWorkspaceId: vi.fn(),
  rateLimit: vi.fn(),
  resolveSessionUser: vi.fn(),
  signUpload: vi.fn(),
  suspended: vi.fn(),
  topicAccess: vi.fn(),
  triggerAutoExtract: vi.fn(),
  validateFinanceFinalize: vi.fn(),
  validateFinanceUpload: vi.fn(),
}));

vi.mock('@tuturuuu/supabase/next/server', () => ({
  createAdminClient: mocks.createAdminClient,
  createClient: mocks.createClient,
}));
vi.mock('@tuturuuu/utils/workspace-helper', () => ({
  getPermissions: mocks.getPermissions,
  normalizeWorkspaceId: mocks.normalizeWorkspaceId,
}));
vi.mock('@tuturuuu/utils/abuse-protection/user-suspension', () => ({
  isUserCurrentlySuspended: mocks.suspended,
}));
vi.mock('@tuturuuu/utils/abuse-protection', () => ({
  buildAbuseRiskSubjects: () => [],
  extractIPFromHeaders: () => null,
}));
vi.mock('@/lib/infrastructure/log-drain', () => ({
  setLogDrainUserContext: vi.fn(),
}));
vi.mock('@/lib/server-timing', () => ({
  resolveTimedSessionUser: mocks.resolveSessionUser,
}));
vi.mock('@/lib/rate-limit', () => ({
  checkRateLimitRedis: mocks.rateLimit,
  getRedisClient: mocks.legacyCounterStore,
}));
vi.mock('@tuturuuu/utils/upstash-rest', () => ({
  getUpstashRestRedisClient: mocks.intentStore,
}));
vi.mock('@tuturuuu/finance-core/storage-access', () => ({
  canAccessFinanceTransactionStoragePath: mocks.canAccessFinance,
}));
vi.mock('@tuturuuu/finance-core/storage-limits', () => ({
  validateFinalizedFinanceTransactionAttachment: mocks.validateFinanceFinalize,
  validateFinanceTransactionAttachmentUploadRequest:
    mocks.validateFinanceUpload,
}));
vi.mock('@tuturuuu/storage-core/workspace-storage-provider', () => ({
  createWorkspaceStorageUploadPayload: mocks.signUpload,
  getWorkspaceStorageObjectMetadataForProvider: mocks.headObject,
  WorkspaceStorageError: class WorkspaceStorageError extends Error {
    constructor(
      message: string,
      readonly status: number
    ) {
      super(message);
    }
  },
}));
vi.mock('@tuturuuu/storage-core/workspace-storage-auto-extract', () => ({
  triggerWorkspaceStorageAutoExtract: mocks.triggerAutoExtract,
}));
vi.mock(
  '@/legacy-api-routes/v1/workspaces/[wsId]/topic-announcements/shared',
  () => ({
    resolveTopicAnnouncementsAccess: mocks.topicAccess,
    TOPIC_ANNOUNCEMENT_ATTACHMENT_CONTENT_TYPES: ['application/pdf'],
    TOPIC_ANNOUNCEMENT_ATTACHMENT_UPLOAD_PATH:
      'topic-announcements/attachments',
    TOPIC_ANNOUNCEMENT_MAX_ATTACHMENT_BYTES: 10 * 1024 * 1024,
  })
);

const wsId = '00000000-0000-0000-0000-000000000000';
const actor = { id: 'workspace-actor', email: 'actor@example.test' };
const fixtureSecret = 'drive-upload-test-signing-fixture';
const filename = 'workshop.pptx';
const uploadedSize = 1200;
let fixtureUploadId: string;

type Action = 'upload-url' | 'finalize-upload';

function cliSession(user = actor) {
  return createCliAppSession(
    { userId: user.id, email: user.email },
    { secret: fixtureSecret }
  );
}

function cliDriveSession(
  user = actor,
  options: {
    expiresInSeconds?: number;
    now?: Date;
    operations?: readonly CliDriveStorageOperation[];
    workspaceId?: string;
  } = {}
) {
  return createCliDriveSessionToken(
    {
      email: user.email,
      expiresInSeconds: options.expiresInSeconds ?? 300,
      operations: options.operations ?? ['upload'],
      userId: user.id,
      workspaceId: options.workspaceId ?? wsId,
    },
    { now: options.now, secret: fixtureSecret }
  );
}

function appToken(
  targetApp: 'platform' | 'wiki' | 'finance' | 'drive',
  originApp: string = targetApp,
  scopes?: string[]
) {
  return createAppSessionToken(
    { originApp, targetApp, userId: actor.id, scopes },
    { secret: fixtureSecret }
  ).token;
}

function post(
  action: Action,
  {
    bearer,
    cookie,
    folder,
    mobileCredential,
    payload,
    workspace = wsId,
  }: {
    bearer?: string;
    cookie?: string;
    folder?: string;
    mobileCredential?: string;
    payload?: Record<string, unknown>;
    workspace?: string;
  } = {}
) {
  const headers = new Headers();
  if (bearer) headers.set('Authorization', `Bearer ${bearer}`);
  if (cookie) headers.set('Cookie', `${APP_SESSION_COOKIE_NAME}=${cookie}`);
  if (mobileCredential) headers.set(MOBILE_CLIENT_HEADER, mobileCredential);
  const path = folder ? `${folder}/${filename}` : filename;
  const request = new Request(
    `https://web.example.test/api/v1/workspaces/${workspace}/storage/${action}`,
    {
      method: 'POST',
      headers,
      body: JSON.stringify(
        action === 'upload-url'
          ? { filename, size: uploadedSize, path: folder, ...payload }
          : { path, uploadId: fixtureUploadId, ...payload }
      ),
    }
  );
  const handler = action === 'upload-url' ? createUploadUrl : finalizeUpload;
  return handler(request, { params: Promise.resolve({ wsId: workspace }) });
}

beforeEach(async () => {
  vi.resetAllMocks();
  vi.stubEnv('TUTURUUU_APP_COORDINATION_SECRET', fixtureSecret);
  vi.stubEnv('STORAGE_ACCESS_AUDIT_ENABLED', 'false');
  mocks.createAdminClient.mockResolvedValue({ auth: {} });
  mocks.createClient.mockResolvedValue({ auth: {} });
  mocks.resolveSessionUser.mockResolvedValue({ user: null, authError: null });
  mocks.getPermissions.mockResolvedValue({
    withoutPermission: (permission: string) => permission !== 'manage_drive',
    containsPermission: (permission: string) => permission === 'manage_drive',
  });
  mocks.normalizeWorkspaceId.mockImplementation(async (id) => id);
  mocks.suspended.mockResolvedValue(false);
  mocks.rateLimit.mockResolvedValue({ allowed: true });
  mocks.incrementLegacyCounter.mockResolvedValue({ n: 1 });
  mocks.legacyCounterStore.mockResolvedValue({
    incrRateWindow: mocks.incrementLegacyCounter,
  });
  const entries = new Map<string, unknown>();
  mocks.intentStore.mockResolvedValue({
    get: async (key: string) => entries.get(key) ?? null,
    set: async (key: string, value: unknown, options: { nx?: boolean }) => {
      if (options?.nx && entries.has(key)) return null;
      entries.set(key, value);
      return 'OK';
    },
  });
  fixtureUploadId = await issueDriveUploadIntent(
    { userId: actor.id, wsId, path: filename },
    { provider: 'r2', size: uploadedSize }
  );
  mocks.intentStore.mockClear();
  mocks.headObject.mockImplementation(async (_wsId, provider, path) => ({
    path,
    provider,
    size: uploadedSize,
  }));
  mocks.validateFinanceFinalize.mockResolvedValue({ ok: true });
  mocks.validateFinanceUpload.mockResolvedValue({ ok: true });
  mocks.signUpload.mockResolvedValue({
    signedUrl: 'https://r2.example.test/signed-url',
    path: `signed-${filename}`,
    provider: 'r2',
  });
  mocks.triggerAutoExtract.mockResolvedValue({ status: 'skipped' });
});

afterEach(() => vi.unstubAllEnvs());

export {
  type Action,
  WorkspaceStorageError,
  actor,
  appToken,
  cliDriveSession,
  cliSession,
  filename,
  fixtureSecret,
  issueDriveUploadIntent,
  mocks,
  post,
  uploadedSize,
  wsId,
};
