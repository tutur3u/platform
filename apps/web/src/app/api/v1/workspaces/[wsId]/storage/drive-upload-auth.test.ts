import { createAppCoordinationToken } from '@tuturuuu/auth/app-coordination';
import {
  APP_SESSION_COOKIE_NAME,
  createAppSessionToken,
} from '@tuturuuu/auth/app-session';
import { createCliAppSession } from '@tuturuuu/auth/cli-session';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
vi.mock('@/lib/rate-limit', () => ({ checkRateLimitRedis: mocks.rateLimit }));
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
    payload,
    workspace = wsId,
  }: {
    bearer?: string;
    cookie?: string;
    folder?: string;
    payload?: Record<string, unknown>;
    workspace?: string;
  } = {}
) {
  const headers = new Headers();
  if (bearer) headers.set('Authorization', `Bearer ${bearer}`);
  if (cookie) headers.set('Cookie', `${APP_SESSION_COOKIE_NAME}=${cookie}`);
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

describe.each<Action>(['upload-url', 'finalize-upload'])(
  '%s CLI access',
  (action) => {
    it('accepts the verified CLI bearer and authorizes its principal against the route workspace', async () => {
      const response = await post(action, {
        bearer: cliSession().access.token,
        cookie: appToken('wiki'),
      });
      expect(response.status).toBe(200);
      expect(mocks.getPermissions).toHaveBeenCalledWith({
        user: expect.objectContaining(actor),
        wsId,
      });
      expect(mocks.createClient).not.toHaveBeenCalled();
      expect(mocks.suspended).toHaveBeenCalledWith(actor.id);
      expect(mocks.rateLimit).toHaveBeenCalledWith(
        `drive:cli:upload:${actor.id}`,
        { windowMs: 60_000, maxRequests: 120 },
        { failClosed: true }
      );
      if (action === 'upload-url') {
        expect(mocks.signUpload).toHaveBeenCalledWith(
          wsId,
          expect.stringMatching(/-workshop\.pptx$/u),
          { path: '', upsert: false, size: 1200, contentType: undefined }
        );
        expect(await response.json()).toMatchObject({
          provider: 'r2',
          uploadId: expect.any(String),
        });
      } else {
        expect(mocks.triggerAutoExtract).toHaveBeenCalledWith(
          wsId,
          expect.objectContaining({
            path: filename,
            provider: 'r2',
          })
        );
      }
    });

    it('denies non-members and members without manage_drive', async () => {
      mocks.getPermissions.mockResolvedValueOnce(null).mockResolvedValueOnce({
        withoutPermission: () => true,
        containsPermission: () => false,
      });
      const bearer = cliSession().access.token;
      expect((await post(action, { bearer })).status).toBe(401);
      expect((await post(action, { bearer })).status).toBe(403);
      expect(mocks.signUpload).not.toHaveBeenCalled();
      expect(mocks.triggerAutoExtract).not.toHaveBeenCalled();
    });

    it('refuses other targets, non-CLI origin, missing scope, refresh, and cookie-only CLI credentials', async () => {
      const cli = cliSession();
      for (const credentials of [
        { bearer: appToken('wiki', 'cli', ['cli:access']) },
        { bearer: appToken('platform', 'wiki', ['cli:access']) },
        { bearer: appToken('platform', 'cli') },
        { bearer: cli.refresh.token },
        {
          bearer: createCliAppSession(
            { userId: actor.id },
            {
              secret: fixtureSecret,
              now: new Date(0),
            }
          ).access.token,
        },
        {
          bearer: createAppCoordinationToken(
            {
              userId: actor.id,
              originApp: 'cli',
              targetApp: 'platform',
              scopes: ['cli:access'],
            },
            { secret: fixtureSecret }
          ).token,
        },
        { cookie: cli.access.token },
      ]) {
        expect((await post(action, credentials)).status).toBe(401);
      }
      expect(mocks.getPermissions).not.toHaveBeenCalled();
      expect(mocks.signUpload).not.toHaveBeenCalled();
      expect(mocks.triggerAutoExtract).not.toHaveBeenCalled();
    });

    it('blocks suspended users and fails closed if suspension cannot be verified', async () => {
      mocks.suspended
        .mockResolvedValueOnce(true)
        .mockRejectedValueOnce(new Error('unavailable'));
      const bearer = cliSession().access.token;
      expect((await post(action, { bearer })).status).toBe(403);
      expect((await post(action, { bearer })).status).toBe(500);
      expect(mocks.getPermissions).not.toHaveBeenCalled();
    });

    it('enforces write rate limits and refuses requests if the store is unavailable', async () => {
      mocks.rateLimit
        .mockResolvedValueOnce({
          allowed: false,
          reset: Math.floor(Date.now() / 1000) + 10,
        })
        .mockResolvedValueOnce({ allowed: false, unavailable: true });
      const bearer = cliSession().access.token;
      expect((await post(action, { bearer })).status).toBe(429);
      expect((await post(action, { bearer })).status).toBe(503);
      expect(mocks.getPermissions).not.toHaveBeenCalled();
      expect(mocks.intentStore).not.toHaveBeenCalled();
    });

    it('denies invalid and expired explicit CLI bearers alongside a valid Drive cookie', async () => {
      const cookie = appToken('drive');
      const expired = createCliAppSession(
        { userId: actor.id },
        { secret: fixtureSecret, now: new Date(0) }
      ).access.token;
      for (const bearer of ['ttr_app_invalid', expired]) {
        expect((await post(action, { bearer, cookie })).status).toBe(401);
      }
      expect(mocks.getPermissions).not.toHaveBeenCalled();
      expect(mocks.createClient).not.toHaveBeenCalled();
    });

    it.each([
      'finance/transactions/fixture',
      'Finance/transactions/fixture',
      '%66inance/transactions/fixture',
      '%2566inance/%2574ransactions/fixture',
      'topic-announcements/attachments',
      '.tuturuuu/mobile-deployment-vault',
    ])('keeps %s outside the CLI upload surface', async (folder) => {
      const response = await post(action, {
        bearer: cliSession().access.token,
        folder,
      });
      expect(response.status).toBe(403);
      expect(mocks.canAccessFinance).not.toHaveBeenCalled();
      expect(mocks.topicAccess).not.toHaveBeenCalled();
      expect(mocks.signUpload).not.toHaveBeenCalled();
      expect(mocks.triggerAutoExtract).not.toHaveBeenCalled();
    });

    it.each(['drive', 'finance'] as const)(
      'preserves finance attachment mutations for %s sessions',
      async (targetApp) => {
        mocks.getPermissions.mockResolvedValue({
          withoutPermission: () => true,
          containsPermission: () => false,
        });
        mocks.canAccessFinance.mockResolvedValue(true);
        const folder = 'finance/transactions/fixture';
        const uploadId =
          action === 'finalize-upload'
            ? await issueDriveUploadIntent(
                { userId: actor.id, wsId, path: `${folder}/${filename}` },
                { provider: 'r2', size: uploadedSize }
              )
            : undefined;
        const response = await post(action, {
          bearer: appToken(targetApp),
          folder,
          payload: { uploadId },
        });
        expect(response.status).toBe(200);
        expect(mocks.canAccessFinance).toHaveBeenCalledWith(
          expect.objectContaining({
            access: 'write',
            normalizedWsId: wsId,
            userId: actor.id,
          })
        );
        expect(mocks.suspended).not.toHaveBeenCalled();
      }
    );

    it('preserves the web session and shared path validation', async () => {
      mocks.resolveSessionUser.mockResolvedValue({
        user: actor,
        authError: null,
      });
      expect((await post(action)).status).toBe(200);
      expect(mocks.suspended).not.toHaveBeenCalled();
      const bearer = cliSession().access.token;
      const response = await post(action, {
        bearer,
        payload: { path: '../outside' },
      });
      expect(response.status).toBe(400);
    });
  }
);

it('enforces the Drive upload metadata and overwrite policy for CLI sessions', async () => {
  const bearer = cliSession().access.token;
  for (const [payload, status] of [
    [{ size: 0 }, 400],
    [{ size: 100 * 1024 * 1024 + 1 }, 413],
    [{ filename: 'script.sh' }, 415],
    [{ upsert: true }, 403],
  ] as const) {
    expect((await post('upload-url', { bearer, payload })).status).toBe(status);
  }
  expect(mocks.signUpload).not.toHaveBeenCalled();
});

describe('signed Drive upload intents', () => {
  const signedPath = `signed-${filename}`;

  async function signAsWeb() {
    mocks.resolveSessionUser.mockResolvedValue({
      user: actor,
      authError: null,
    });
    const response = await post('upload-url');
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({
      path: signedPath,
      uploadId: expect.any(String),
    });
    return { path: signedPath, uploadId: body.uploadId as string };
  }

  it('binds the signed path to the uploader and workspace across browser and CLI sessions', async () => {
    const signed = await signAsWeb();
    const other = cliSession({
      id: 'other-drive-manager',
      email: 'other@example.test',
    });
    expect(
      (
        await post('finalize-upload', {
          bearer: other.access.token,
          payload: signed,
        })
      ).status
    ).toBe(403);
    expect(
      (
        await post('finalize-upload', {
          workspace: '33333333-3333-4333-8333-333333333333',
          payload: signed,
        })
      ).status
    ).toBe(403);
    expect(
      (
        await post('finalize-upload', {
          payload: { ...signed, path: 'other-stored-object.zip' },
        })
      ).status
    ).toBe(403);
    expect(mocks.headObject).not.toHaveBeenCalled();

    const correct = await post('finalize-upload', {
      bearer: cliSession().access.token,
      payload: {
        ...signed,
        contentType: 'application/zip',
        originalFilename: 'wrong.zip',
      },
    });
    expect(correct.status).toBe(200);
    expect(mocks.triggerAutoExtract).toHaveBeenCalledExactlyOnceWith(wsId, {
      path: signedPath,
      provider: 'r2',
      requestOrigin: 'https://web.example.test',
    });
  });

  it('consumes the intent exactly once across concurrent web and CLI requests', async () => {
    const signed = await signAsWeb();
    const responses = await Promise.all([
      post('finalize-upload', { payload: signed }),
      post('finalize-upload', {
        bearer: cliSession().access.token,
        payload: signed,
      }),
    ]);
    expect(responses.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(mocks.headObject).toHaveBeenCalledTimes(1);
    expect(mocks.triggerAutoExtract).toHaveBeenCalledTimes(1);
    expect((await post('finalize-upload', { payload: signed })).status).toBe(
      409
    );
    expect(mocks.triggerAutoExtract).toHaveBeenCalledTimes(1);
  });

  it('rejects an existing path without an intent and a signed path with an expired intent', async () => {
    const signed = await signAsWeb();
    expect(
      (
        await post('finalize-upload', {
          payload: { path: 'existing.zip', uploadId: undefined },
        })
      ).status
    ).toBe(400);
    const now = Date.now();
    const date = vi.spyOn(Date, 'now').mockReturnValue(now + 21 * 60_000);
    try {
      expect((await post('finalize-upload', { payload: signed })).status).toBe(
        409
      );
    } finally {
      date.mockRestore();
    }
    expect(mocks.headObject).not.toHaveBeenCalled();
    expect(mocks.triggerAutoExtract).not.toHaveBeenCalled();
  });

  it('requires the stored object to match the signed upload size before extracting', async () => {
    const signed = await signAsWeb();
    mocks.headObject.mockResolvedValue({
      path: signedPath,
      provider: 'r2',
      size: 1,
    });
    expect((await post('finalize-upload', { payload: signed })).status).toBe(
      409
    );
    expect(mocks.triggerAutoExtract).not.toHaveBeenCalled();
  });

  it('fails closed if the intent store is unavailable for either route', async () => {
    const signed = await signAsWeb();
    mocks.intentStore.mockResolvedValue(null);
    expect((await post('upload-url')).status).toBe(503);
    expect((await post('finalize-upload', { payload: signed })).status).toBe(
      503
    );
    expect(mocks.headObject).not.toHaveBeenCalled();
    expect(mocks.triggerAutoExtract).not.toHaveBeenCalled();
  });
});
