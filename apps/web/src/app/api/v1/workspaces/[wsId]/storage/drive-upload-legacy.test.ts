import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { createMobileClientCredential } from '@/lib/auth/mobile-client-credential';
import {
  WorkspaceStorageError,
  actor,
  appToken,
  cliDriveSession,
  fixtureSecret,
  mocks,
  post,
  wsId,
} from './drive-upload-test-fixtures';

describe('legacy Drive finalization window', () => {
  const missingIntent = {
    path: 'signed-archive.zip',
    uploadId: undefined,
    contentType: 'application/zip',
    originalFilename: 'forged.zip',
  };
  const userHash = createHash('sha256').update(actor.id).digest('hex');
  const cookie = () => ({ cookie: appToken('drive') });

  async function signLegacyUpload(
    credentials: Parameters<typeof post>[1] = cookie()
  ) {
    mocks.signUpload.mockResolvedValueOnce({
      signedUrl: 'https://r2.example.test/legacy-target',
      path: missingIntent.path,
      provider: 'r2',
    });
    const signed = await post('upload-url', {
      ...credentials,
      payload: { filename: 'archive.zip' },
    });
    expect(signed.status).toBe(200);
    expect(await signed.json()).toMatchObject({ path: missingIntent.path });
  }

  it.each(['drive', 'finance', 'cli'] as const)(
    'requires an intent for %s app-session bearers even with a cookie',
    async (target) => {
      const bearer =
        target === 'cli' ? cliDriveSession().token : appToken(target);
      const response = await post('finalize-upload', {
        bearer,
        cookie: appToken('drive'),
        payload: missingIntent,
      });
      expect(response.status).toBe(400);
      expect(mocks.headObject).not.toHaveBeenCalled();
      expect(mocks.incrementLegacyCounter).not.toHaveBeenCalled();
    }
  );

  it('checks storage and counts each no-ID cookie request without extracting on replay', async () => {
    await signLegacyUpload();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const finalize = () =>
        post('finalize-upload', { ...cookie(), payload: missingIntent });
      const first = await finalize();
      const replay = await finalize();
      expect(first.status).toBe(200);
      expect(replay.status).toBe(200);
      expect(await first.json()).toEqual(await replay.json());
      expect(mocks.headObject).toHaveBeenCalledWith(
        wsId,
        'r2',
        missingIntent.path
      );
      expect(mocks.triggerAutoExtract).not.toHaveBeenCalled();
      expect(mocks.validateFinanceFinalize).toHaveBeenCalledWith({
        path: missingIntent.path,
        wsId,
        cleanupInvalid: false,
      });
      expect(mocks.incrementLegacyCounter).toHaveBeenCalledTimes(2);
      expect(mocks.incrementLegacyCounter).toHaveBeenCalledWith(
        expect.stringMatching(
          /^drive:legacy-finalize:\d{4}-\d{2}-\d{2}:web-cookie$/u
        ),
        30 * 24 * 60 * 60 * 1000
      );
      expect(warn).toHaveBeenCalledTimes(2);
      expect(warn).toHaveBeenCalledWith('drive.legacy_upload_finalize', {
        route: '/api/v1/workspaces/[wsId]/storage/finalize-upload',
        wsId,
        authType: 'web-cookie',
        userHash,
        clientKind: 'web-cookie',
        day: expect.any(String),
        dailyCount: 1,
      });
    } finally {
      warn.mockRestore();
    }
  });

  it.each([
    [false, 'supabase-bearer'],
    [true, 'mobile-verified'],
  ] as const)(
    'preserves verified Supabase bearers with native credential present = %s',
    async (signedMobile, kind) => {
      const sessionId = 'fixture-native-session';
      const claims = Buffer.from(
        JSON.stringify({ sub: actor.id, session_id: sessionId })
      ).toString('base64url');
      const bearer = `fixture.${claims}.signature`;
      const native = signedMobile
        ? createMobileClientCredential(
            { userId: actor.id, sessionId },
            { secret: fixtureSecret }
          ).token
        : undefined;
      mocks.resolveSessionUser.mockResolvedValue({
        user: actor,
        authError: null,
      });
      await signLegacyUpload({ bearer, mobileCredential: native });
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        const response = await post('finalize-upload', {
          bearer,
          mobileCredential: native,
          payload: missingIntent,
        });
        expect(response.status).toBe(200);
        expect(mocks.triggerAutoExtract).not.toHaveBeenCalled();
        const [request] = mocks.createClient.mock.calls.at(-1) ?? [];
        expect(request.headers.get('authorization')).toBe(`Bearer ${bearer}`);
        expect(request.headers.get('cookie')).toBeNull();
        expect(mocks.incrementLegacyCounter).toHaveBeenCalledWith(
          expect.stringMatching(new RegExp(`:${kind}$`, 'u')),
          expect.any(Number)
        );
        expect(warn).toHaveBeenCalledWith(
          'drive.legacy_upload_finalize',
          expect.objectContaining({
            authType: 'supabase-bearer',
            clientKind: kind,
            userHash,
          })
        );
      } finally {
        warn.mockRestore();
      }
    }
  );

  it('logs legacy use even if its counter is unavailable', async () => {
    await signLegacyUpload();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mocks.incrementLegacyCounter.mockRejectedValue(
      new Error('counter store offline')
    );
    try {
      const response = await post('finalize-upload', {
        cookie: appToken('drive'),
        payload: missingIntent,
      });
      expect(response.status).toBe(200);
      expect(warn).toHaveBeenCalledWith(
        'drive.legacy_upload_finalize',
        expect.objectContaining({ dailyCount: null })
      );
    } finally {
      warn.mockRestore();
    }
  });

  it('requires the same signed actor, provider object and byte length', async () => {
    const finalize = () =>
      post('finalize-upload', { ...cookie(), payload: missingIntent });
    expect((await finalize()).status).toBe(409);
    expect(mocks.headObject).not.toHaveBeenCalled();

    await signLegacyUpload();
    mocks.resolveSessionUser.mockResolvedValue({
      user: { ...actor, id: 'different-user' },
      authError: null,
    });
    const wrongActor = await post('finalize-upload', {
      payload: missingIntent,
    });
    expect(wrongActor.status).toBe(409);
    expect(mocks.headObject).not.toHaveBeenCalled();

    mocks.headObject
      .mockRejectedValueOnce(new WorkspaceStorageError('missing', 404))
      .mockResolvedValueOnce({
        path: missingIntent.path,
        provider: 'r2',
        size: 1,
      });
    expect((await finalize()).status).toBe(409);
    expect((await finalize()).status).toBe(409);
    expect(mocks.triggerAutoExtract).not.toHaveBeenCalled();
    expect(mocks.validateFinanceFinalize).not.toHaveBeenCalled();
    expect(mocks.incrementLegacyCounter).not.toHaveBeenCalled();
  });

  it('never treats a malformed or unknown supplied ID as legacy', async () => {
    for (const [uploadId, status] of [
      ['', 400],
      ['1ea8a985-4ad8-4e86-8ab5-23b12748fa6f', 409],
    ] as const) {
      const response = await post('finalize-upload', {
        cookie: appToken('drive'),
        payload: { ...missingIntent, uploadId },
      });
      expect(response.status).toBe(status);
    }
    expect(mocks.headObject).not.toHaveBeenCalled();
    expect(mocks.incrementLegacyCounter).not.toHaveBeenCalled();
  });
});
