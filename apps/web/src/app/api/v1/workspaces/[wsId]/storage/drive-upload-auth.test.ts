import { createAppCoordinationToken } from '@tuturuuu/auth/app-coordination';
import {
  APP_SESSION_COOKIE_NAME,
  WEB_APP_SESSION_COOKIE_NAME,
} from '@tuturuuu/auth/app-session';
import { CLI_DRIVE_SESSION_MAX_TTL_SECONDS } from '@tuturuuu/auth/cli-session';
import { describe, expect, it, vi } from 'vitest';
import {
  type Action,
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
} from './drive-upload-test-fixtures';

const otherWsId = '33333333-3333-4333-8333-333333333333';
const fixtureSha256 = 'a'.repeat(64);

describe.each<Action>(['upload-url', 'finalize-upload'])(
  '%s CLI Drive session access',
  (action) => {
    it('accepts a verified workspace- and upload-scoped CLI drive bearer and writes an audit record', async () => {
      const info = vi.spyOn(console, 'info').mockImplementation(() => {});
      try {
        const response = await post(action, {
          bearer: cliDriveSession().token,
          cookie: appToken('wiki'),
          payload:
            action === 'finalize-upload'
              ? { sha256: fixtureSha256 }
              : undefined,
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
        expect(mocks.intentStore).toHaveBeenCalledWith({
          family: 'replay',
          fairness: { principal: actor.id, source: 'unknown' },
        });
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
          expect(info).toHaveBeenCalledWith(
            '[audit] drive.cli',
            expect.objectContaining({
              actorId: actor.id,
              op: 'upload_intent',
              outcome: 'allowed',
              size: uploadedSize,
              targetApp: 'drive',
              wsId,
            })
          );
        } else {
          expect(mocks.triggerAutoExtract).toHaveBeenCalledWith(
            wsId,
            expect.objectContaining({
              path: filename,
              provider: 'r2',
            })
          );
          expect(await response.json()).toMatchObject({
            object: { path: filename, provider: 'r2', size: uploadedSize },
          });
          expect(info).toHaveBeenCalledWith(
            '[audit] drive.cli',
            expect.objectContaining({
              actorId: actor.id,
              clientSha256: fixtureSha256,
              op: 'upload_finalized',
              outcome: 'allowed',
              path: filename,
              size: uploadedSize,
              targetApp: 'drive',
              wsId,
            })
          );
        }
      } finally {
        info.mockRestore();
      }
    });

    it('denies non-members and members without manage_drive', async () => {
      mocks.getPermissions.mockResolvedValueOnce(null).mockResolvedValueOnce({
        withoutPermission: () => true,
        containsPermission: () => false,
      });
      const bearer = cliDriveSession().token;
      expect((await post(action, { bearer })).status).toBe(401);
      expect((await post(action, { bearer })).status).toBe(403);
      expect(mocks.signUpload).not.toHaveBeenCalled();
      expect(mocks.triggerAutoExtract).not.toHaveBeenCalled();
    });

    it('refuses raw CLI sessions, broad origin_app=cli drive tokens, over-TTL tokens, other targets, refresh, and cookie-only credentials with 401', async () => {
      const cli = cliSession();
      const driveScoped = cliDriveSession();
      const broadCliDriveToken = appToken('drive', 'cli');
      const info = vi.spyOn(console, 'info').mockImplementation(() => {});
      try {
        for (const credentials of [
          { bearer: cli.access.token },
          { bearer: cli.refresh.token },
          { bearer: broadCliDriveToken },
          { bearer: appToken('wiki', 'cli', ['cli:access']) },
          { bearer: appToken('platform', 'wiki', ['cli:access']) },
          { bearer: appToken('platform', 'cli') },
          {
            bearer: cliDriveSession(actor, { now: new Date(0) }).token,
          },
          {
            bearer: createAppCoordinationToken(
              {
                expiresInSeconds: CLI_DRIVE_SESSION_MAX_TTL_SECONDS + 60,
                originApp: 'cli',
                scopes: ['drive:storage:upload'],
                targetApp: 'drive',
                userId: actor.id,
                workspaceId: wsId,
              },
              { secret: fixtureSecret }
            ).token,
          },
          { cookie: cli.access.token },
          { cookie: driveScoped.token },
        ]) {
          expect((await post(action, credentials)).status).toBe(401);
        }
        expect(info).toHaveBeenCalledWith(
          '[audit] drive.cli',
          expect.objectContaining({
            actorId: actor.id,
            op: action === 'upload-url' ? 'upload_intent' : 'upload_finalized',
            outcome: 'denied',
            targetApp: 'drive',
          })
        );
        const logged = JSON.stringify(info.mock.calls);
        expect(logged).not.toContain(cli.access.token);
        expect(logged).not.toContain(broadCliDriveToken);
      } finally {
        info.mockRestore();
      }
      expect(mocks.getPermissions).not.toHaveBeenCalled();
      expect(mocks.signUpload).not.toHaveBeenCalled();
      expect(mocks.triggerAutoExtract).not.toHaveBeenCalled();
    });

    it('refuses wrong workspace, unresolvable workspace, and non-upload scoped CLI drive tokens with 403', async () => {
      expect(
        (
          await post(action, {
            bearer: cliDriveSession(actor, { workspaceId: otherWsId }).token,
          })
        ).status
      ).toBe(403);
      mocks.normalizeWorkspaceId.mockRejectedValueOnce(new Error('not found'));
      expect(
        (
          await post(action, {
            bearer: cliDriveSession().token,
            workspace: 'unknown-ws',
          })
        ).status
      ).toBe(403);
      expect(
        (
          await post(action, {
            bearer: cliDriveSession(actor, { operations: ['list'] }).token,
          })
        ).status
      ).toBe(403);
      expect(
        (
          await post(action, {
            bearer: cliDriveSession(actor, { operations: ['stat'] }).token,
          })
        ).status
      ).toBe(403);
      expect(mocks.signUpload).not.toHaveBeenCalled();
      expect(mocks.triggerAutoExtract).not.toHaveBeenCalled();
    });

    it('blocks suspended users and fails closed if suspension cannot be verified', async () => {
      mocks.suspended
        .mockResolvedValueOnce(true)
        .mockRejectedValueOnce(new Error('unavailable'));
      const bearer = cliDriveSession().token;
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
      const bearer = cliDriveSession().token;
      expect((await post(action, { bearer })).status).toBe(429);
      expect((await post(action, { bearer })).status).toBe(503);
      expect(mocks.getPermissions).not.toHaveBeenCalled();
      expect(mocks.intentStore).not.toHaveBeenCalled();
    });

    it('denies invalid, expired, and raw CLI bearers alongside a valid Drive cookie', async () => {
      const cookie = appToken('drive');
      const expired = cliDriveSession(actor, { now: new Date(0) }).token;
      for (const bearer of [
        'ttr_app_invalid',
        expired,
        cliSession().access.token,
      ]) {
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
        bearer: cliDriveSession().token,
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
      const bearer = cliDriveSession().token;
      const response = await post(action, {
        bearer,
        payload: { path: '../outside' },
      });
      expect(response.status).toBe(400);
    });
  }
);

it('enforces the Drive upload metadata and overwrite policy for CLI sessions', async () => {
  const bearer = cliDriveSession().token;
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
    const other = cliDriveSession({
      id: 'other-drive-manager',
      email: 'other@example.test',
    });
    expect(
      (
        await post('finalize-upload', {
          bearer: other.token,
          payload: signed,
        })
      ).status
    ).toBe(403);
    expect(
      (
        await post('finalize-upload', {
          workspace: otherWsId,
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
      bearer: cliDriveSession().token,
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
        bearer: cliDriveSession().token,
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

  it('rejects an app bearer without an intent and any expired intent', async () => {
    const signed = await signAsWeb();
    expect(
      (
        await post('finalize-upload', {
          bearer: cliDriveSession().token,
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

describe('resolveWorkspaceStorageRouteAuth CLI origin guard', () => {
  it.each([
    {
      credential: 'bearer',
      headers: new Headers({
        Authorization: `Bearer ${appToken('drive', 'cli')}`,
      }),
    },
    {
      credential: 'cookie selected after an unrelated app cookie',
      headers: new Headers({
        Cookie: `${WEB_APP_SESSION_COOKIE_NAME}=${appToken('wiki')}; ${APP_SESSION_COOKIE_NAME}=${appToken('drive', 'cli')}`,
      }),
    },
  ])(
    'refuses a verified CLI $credential on ordinary storage routes',
    async ({ headers }) => {
      const { resolveWorkspaceStorageRouteAuth } =
        await import('@/legacy-api-routes/v1/workspaces/[wsId]/storage/route-auth');
      const result = await resolveWorkspaceStorageRouteAuth(
        new Request(
          `https://web.example.test/api/v1/workspaces/${wsId}/storage/share?path=deck.pptx`,
          { headers }
        ),
        wsId
      );
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.response.status).toBe(401);
      }
      expect(mocks.getPermissions).not.toHaveBeenCalled();
    }
  );

  it('accepts a browser Drive session behind an unrelated app cookie', async () => {
    const { resolveWorkspaceStorageRouteAuth } =
      await import('@/legacy-api-routes/v1/workspaces/[wsId]/storage/route-auth');
    const result = await resolveWorkspaceStorageRouteAuth(
      new Request(
        `https://web.example.test/api/v1/workspaces/${wsId}/storage/share?path=deck.pptx`,
        {
          headers: {
            Cookie: `${WEB_APP_SESSION_COOKIE_NAME}=${appToken('wiki')}; ${APP_SESSION_COOKIE_NAME}=${appToken('drive')}`,
          },
        }
      ),
      wsId
    );

    expect(result.ok).toBe(true);
    expect(mocks.getPermissions).toHaveBeenCalledOnce();
  });
});

it('refuses a CLI upload filename that finalization would normalize to a different path', async () => {
  const response = await post('upload-url', {
    bearer: cliDriveSession().token,
    payload: { filename: `${filename}\t` },
  });

  expect(response.status).toBe(400);
  expect(mocks.signUpload).not.toHaveBeenCalled();
});
