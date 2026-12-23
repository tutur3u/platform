import { getWorkspaceSecretTier } from '@tuturuuu/utils/workspace-secret-policy';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DRIVE_SIGNED_UPLOAD_MAX_BYTES,
  DRIVE_SIGNED_UPLOADS_SETTING,
  handleDriveSignedUpload,
  isDriveSignedUpload,
} from './drive-signed-upload';

const mocks = vi.hoisted(() => ({
  confirm: vi.fn(),
  create: vi.fn(),
  limit: vi.fn(),
  settings: vi.fn(),
  sweep: vi.fn(),
}));
vi.mock('@tuturuuu/storage-core/workspace-storage-held-upload', () => ({
  createWorkspaceStorageHeldUpload: mocks.create,
  finishWorkspaceStorageHeldUpload: mocks.confirm,
  sweepWorkspaceStorageHeldUploads: mocks.sweep,
}));
vi.mock('@tuturuuu/utils/workspace-secrets/read', () => ({
  readWorkspaceSecretValues: mocks.settings,
}));
vi.mock('@/lib/rate-limit', () => ({ checkRateLimitRedis: mocks.limit }));

const admin = {};
const access = {
  admin,
  binding: { adapter: 'custom', canonical_id: 'site-main' },
  normalizedWorkspaceId: 'ws-1',
};
const file = {
  contentType: 'application/pdf',
  filename: 'chapter-1.pdf',
  path: 'comics/book one',
  size: DRIVE_SIGNED_UPLOAD_MAX_BYTES,
};
const target = 'external-projects/custom/comics/book one/chapter-1.pdf';
const proof = {
  sha256: `${'A'.repeat(43)}=`,
  uploadId: '1798000000000-11111111-1111-4111-8111-111111111111',
};
const issue = { ...file, signedUpload: 'issue' };
const confirm = { ...file, ...proof, signedUpload: 'confirm' };
const link = { headers: {}, signedUrl: 'https://storage/url', uploadId: 'id' };

beforeEach(() => {
  vi.resetAllMocks();
  mocks.settings.mockResolvedValue([
    { name: DRIVE_SIGNED_UPLOADS_SETTING, value: 'site-main' },
  ]);
  mocks.limit.mockResolvedValue({ allowed: true, reset: 0 });
  mocks.create.mockResolvedValue(link);
});

function expectNoStorage() {
  expect(mocks.create).not.toHaveBeenCalled();
  expect(mocks.confirm).not.toHaveBeenCalled();
}

describe('signed Drive uploads', () => {
  it('uses a setting that is stored as plain text', () => {
    expect(getWorkspaceSecretTier(DRIVE_SIGNED_UPLOADS_SETTING)).toBe('config');
  });

  it('gives a link for a 50 MB file at the exact project path', async () => {
    const response = await handleDriveSignedUpload(access, issue);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(await response.json()).toEqual({
      data: link,
    });
    expect(mocks.create).toHaveBeenCalledExactlyOnceWith('ws-1', target, {
      contentType: file.contentType,
      size: file.size,
    });
    expect(mocks.sweep).toHaveBeenCalledExactlyOnceWith('ws-1');
    expect(mocks.settings).toHaveBeenCalledExactlyOnceWith(admin, 'ws-1', [
      DRIVE_SIGNED_UPLOADS_SETTING,
    ]);
    expect(mocks.limit).toHaveBeenCalledExactlyOnceWith(
      'external-drive:signed-upload:issue:ws-1',
      { maxRequests: 5, windowMs: 60_000 },
      { failClosed: true }
    );
  });

  it.each([[[]], [[{ value: 'true' }]], [[{ value: 'site-main' }]]])(
    'is on for a linked project with the setting %j',
    async (rows) => {
      mocks.settings.mockResolvedValue(rows);
      expect((await handleDriveSignedUpload(access, issue)).status).toBe(200);
    }
  );

  it('does nothing when the off switch cannot be read', async () => {
    mocks.settings.mockRejectedValue(new Error('unavailable'));
    for (const body of [issue, confirm])
      await expect(handleDriveSignedUpload(access, body)).rejects.toThrow();
    expectNoStorage();
  });

  it.each([
    [[{ value: 'false' }]],
    [[{ value: '' }]],
    [[{ value: null }]],
    [[{ value: 'TRUE ' }]],
    [[{ value: 'other-project' }]],
    [[{ value: 'true' }, { value: 'false' }]],
  ])('is switched off by the setting %j', async (rows) => {
    mocks.settings.mockResolvedValue(rows);
    for (const body of [issue, confirm])
      expect((await handleDriveSignedUpload(access, body)).status).toBe(404);
    expectNoStorage();
  });

  it.each([{ adapter: null }, { canonical_id: null }])(
    'is off for the incomplete link %j',
    async (delta) => {
      const response = await handleDriveSignedUpload(
        { ...access, binding: { ...access.binding, ...delta } },
        issue
      );
      expect(response.status).toBe(404);
      expectNoStorage();
    }
  );

  it.each([
    [413, { size: DRIVE_SIGNED_UPLOAD_MAX_BYTES + 1 }],
    [400, { size: 0 }],
    [400, { size: 1.5 }],
    [400, { sha256: proof.sha256 }],
    [400, { contentType: 'text/html', filename: 'page.html' }],
    [400, { contentType: 'image/svg+xml', filename: 'image.svg' }],
    [400, { contentType: 'image/gif', filename: 'image.gif' }],
    [400, { filename: 'page.html' }],
    [400, { filename: 'chapter.pdf.html' }],
    [400, { filename: ' chapter.pdf' }],
    [400, { filename: 'a/chapter.pdf' }],
    [400, { filename: '../chapter.pdf' }],
    [400, { path: '..' }],
    [400, { path: 'comics/../../other' }],
    [400, { path: 'comics/%2e%2e' }],
    [400, { path: '/comics' }],
    [400, { path: 'comics/' }],
    [400, { path: 'comics\\book' }],
    [400, { path: 'finance' }],
    [400, { path: 'external-projects/other' }],
    [400, { path: 'external-projects/custom' }],
    [400, { upsert: true }],
    [400, { signedUpload: 'other' }],
  ])('answers %i and touches no storage for %j', async (status, delta) => {
    const response = await handleDriveSignedUpload(access, {
      ...issue,
      ...delta,
    });
    expect(response.status).toBe(status);
    expectNoStorage();
    expect(mocks.limit).not.toHaveBeenCalled();
  });

  it.each([
    { sha256: 'short' },
    { sha256: `${'A'.repeat(42)}B=` },
    { sha256: undefined },
    { uploadId: undefined },
    { uploadId: 'x'.repeat(65) },
    { filename: '../chapter.pdf' },
    { path: 'external-projects/other' },
  ])('refuses to finish with %j', async (delta) => {
    const response = await handleDriveSignedUpload(access, {
      ...confirm,
      ...delta,
    });
    expect(response.status).toBe(400);
    expectNoStorage();
  });

  it.each([issue, confirm])(
    'limits calls and fails closed without the counter: $signedUpload',
    async (body) => {
      mocks.limit.mockResolvedValueOnce({
        allowed: false,
        reset: Math.floor(Date.now() / 1000) + 30,
      });
      const limited = await handleDriveSignedUpload(access, body);
      expect(limited.status).toBe(429);
      expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
      mocks.limit.mockResolvedValueOnce({
        allowed: false,
        reset: 0,
        unavailable: true,
      });
      expect((await handleDriveSignedUpload(access, body)).status).toBe(503);
      expectNoStorage();
    }
  );

  it.each([
    ['stored', 200],
    ['missing', 404],
    ['exists', 409],
    ['different', 422],
  ])('finishes a %s file with %i and no new link', async (state, status) => {
    mocks.confirm.mockResolvedValue(state);
    const response = await handleDriveSignedUpload(access, confirm);
    expect(response.status).toBe(status);
    if (status === 200)
      expect(await response.json()).toEqual({
        data: { path: 'comics/book one/chapter-1.pdf' },
      });
    expect(mocks.confirm).toHaveBeenCalledExactlyOnceWith(
      'ws-1',
      target,
      proof.uploadId,
      {
        contentType: file.contentType,
        sha256: proof.sha256,
        size: file.size,
      }
    );
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.limit).toHaveBeenCalledExactlyOnceWith(
      'external-drive:signed-upload:confirm:ws-1',
      { maxRequests: 15, windowMs: 60_000 },
      { failClosed: true }
    );
  });

  it('leaves every other Drive request alone', () => {
    for (const body of [null, 'signedUpload', { name: 'x', path: '' }])
      expect(isDriveSignedUpload(body)).toBe(false);
    expect(isDriveSignedUpload({ signedUpload: null })).toBe(true);
  });
});
