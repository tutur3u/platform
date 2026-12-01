import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runDelegatedCommand } from './delegated-commands';

const baseUrl = 'https://platform.example.test';
const normalizedWsId = '00000000-0000-4000-8000-000000000000';
const signedUrl =
  'https://storage.example.test/signed?signature=fixture-signed';
const drivePath = 'workshops/signed-workshop.pptx';
const uploadId = '11ecface-75ba-4dd7-8891-92b4217c8f1f';
const scopedDriveToken = 'ttr_app_scoped.drive.fixture-secret-token';
const finalizeDriveToken = 'ttr_app_scoped.drive.fixture-finalize-token';
const operatorAccessToken = 'ttr_app_operator.cli.fixture-access-token';
const fileBytes = new Uint8Array([0, 6, 101, 255, 10, 42]);
const fileSha256 = createHash('sha256').update(fileBytes).digest('hex');
const fetchMock = vi.fn<typeof fetch>();
let directory: string;
let configFile: string;
let file: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'ttr-drive-'));
  file = join(directory, 'EduFest-2026-Workshop4-vi.pptx');
  configFile = join(directory, 'config.json');
  await writeFile(file, fileBytes);
  await writeFile(
    configFile,
    JSON.stringify({
      baseUrl,
      session: {
        accessToken: operatorAccessToken,
        refreshToken: 'fixture-refresh',
      },
    })
  );
  vi.stubEnv('TUTURUUU_CONFIG', configFile);
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset().mockRejectedValue(new Error('Unexpected HTTP request'));
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await rm(directory, { recursive: true, force: true });
});

function run(...args: string[]) {
  return runDelegatedCommand(['drive', ...args, '--no-update-check']);
}

function sessionResponse(
  operations: ('upload' | 'list' | 'stat')[],
  token = scopedDriveToken
) {
  return Response.json({
    expiresAt: '2026-12-01T12:15:00.000Z',
    expiresInSeconds: 300,
    operations,
    scopes: operations.map((op) => `drive:storage:${op}`),
    targetApp: 'drive',
    token,
    tokenType: 'bearer',
    workspaceId: normalizedWsId,
  });
}

function signResponse() {
  return Response.json({
    signedUrl,
    uploadId,
    path: drivePath,
    contentType: 'application/octet-stream',
    headers: { 'x-upload-header': 'fixture-header' },
    provider: 'r2',
  });
}

describe('ttr drive upload', () => {
  it('shows help and rejects invalid arguments and oversized/empty files before issuing requests', async () => {
    const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    await run('upload', '--help');
    expect(stdout.mock.calls[0]?.[0]).toContain('ttr drive upload <file>');
    await expect(run('upload', file)).rejects.toThrow('Usage:');
    await expect(run('upload', '--workspace', 'internal')).rejects.toThrow(
      'Usage:'
    );
    await expect(
      run('upload', '--workspace', 'internal', file, 'extra')
    ).rejects.toThrow('Usage:');
    await expect(
      run('upload', '--workspace', 'internal', '--name', '')
    ).rejects.toThrow('Usage:');
    await expect(
      run('upload', '--workspace', 'internal', file, '--upsert')
    ).rejects.toThrow('Unknown option');

    const emptyFile = join(directory, 'empty.pdf');
    await writeFile(emptyFile, new Uint8Array());
    await expect(
      run('upload', emptyFile, '--workspace', 'internal')
    ).rejects.toThrow('File is empty.');

    const oversizedFile = join(directory, 'oversized.pptx');
    await writeFile(oversizedFile, new Uint8Array());
    await truncate(oversizedFile, 100 * 1024 * 1024 + 1);
    await expect(
      run('upload', oversizedFile, '--workspace', 'internal')
    ).rejects.toThrow('File size exceeds 100 MB limit.');

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('exchanges for a scoped drive session, streams bytes, mints a fresh session before finalize, verifies server size, and never persists or prints tokens', async () => {
    let capturedPutBytes: Uint8Array | null = null;
    fetchMock
      .mockResolvedValueOnce(sessionResponse(['upload'], scopedDriveToken))
      .mockResolvedValueOnce(signResponse())
      .mockImplementationOnce(async (_url, init) => {
        expect(init?.body).toBeInstanceOf(ReadableStream);
        capturedPutBytes = new Uint8Array(
          await new Response(init?.body).arrayBuffer()
        );
        return new Response(null, { status: 200 });
      })
      .mockResolvedValueOnce(sessionResponse(['upload'], finalizeDriveToken))
      .mockResolvedValueOnce(
        Response.json({
          message: 'Finalized',
          object: {
            path: drivePath,
            provider: 'r2',
            size: fileBytes.byteLength,
          },
        })
      );

    const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    const stderr = vi.spyOn(process.stderr, 'write').mockReturnValue(true);
    await run(
      'upload',
      file,
      '--workspace',
      'internal',
      '--path',
      'workshops',
      '--name',
      'workshop.pptx',
      '--json'
    );

    const scopedBase = `${baseUrl}/api/v1/workspaces/${normalizedWsId}/storage`;
    expect(
      fetchMock.mock.calls.map(([url, init]) => [String(url), init?.method])
    ).toEqual([
      [`${baseUrl}/api/v1/workspaces/internal/storage/cli-session`, 'POST'],
      [`${scopedBase}/upload-url`, 'POST'],
      [signedUrl, 'PUT'],
      [`${scopedBase}/cli-session`, 'POST'],
      [`${scopedBase}/finalize-upload`, 'POST'],
    ]);

    const issueInit = fetchMock.mock.calls[0]?.[1];
    const signInit = fetchMock.mock.calls[1]?.[1];
    const putInit = fetchMock.mock.calls[2]?.[1];
    const finalizeSessionInit = fetchMock.mock.calls[3]?.[1];
    const finalizeInit = fetchMock.mock.calls[4]?.[1];

    expect(new Headers(issueInit?.headers).get('authorization')).toBe(
      `Bearer ${operatorAccessToken}`
    );
    expect(JSON.parse(String(issueInit?.body))).toEqual({
      operations: ['upload'],
    });

    expect(new Headers(signInit?.headers).get('authorization')).toBe(
      `Bearer ${scopedDriveToken}`
    );
    expect(JSON.parse(String(signInit?.body))).toEqual({
      filename: 'workshop.pptx',
      path: 'workshops',
      size: fileBytes.byteLength,
      contentType: 'application/octet-stream',
    });

    expect(putInit?.redirect).toBe('error');
    expect(new Headers(putInit?.headers).get('authorization')).toBeNull();
    expect(new Headers(putInit?.headers).get('content-length')).toBe(
      String(fileBytes.byteLength)
    );
    expect(new Headers(putInit?.headers).get('x-upload-header')).toBe(
      'fixture-header'
    );
    expect(capturedPutBytes).toEqual(fileBytes);

    expect(new Headers(finalizeSessionInit?.headers).get('authorization')).toBe(
      `Bearer ${operatorAccessToken}`
    );
    expect(JSON.parse(String(finalizeSessionInit?.body))).toEqual({
      operations: ['upload'],
    });

    expect(new Headers(finalizeInit?.headers).get('authorization')).toBe(
      `Bearer ${finalizeDriveToken}`
    );
    expect(JSON.parse(String(finalizeInit?.body))).toEqual({
      path: drivePath,
      sha256: fileSha256,
      uploadId,
    });

    const out = stdout.mock.calls.map((c) => String(c[0])).join('');
    const err = stderr.mock.calls.map((c) => String(c[0])).join('');
    expect(JSON.parse(out)).toEqual({
      path: drivePath,
      size: fileBytes.byteLength,
      sha256: fileSha256,
    });
    expect(out).not.toContain(scopedDriveToken);
    expect(out).not.toContain(finalizeDriveToken);
    expect(out).not.toContain(operatorAccessToken);
    expect(err).not.toContain(scopedDriveToken);
    expect(err).not.toContain(finalizeDriveToken);
    expect(err).not.toContain(operatorAccessToken);

    const savedConfig = await readFile(configFile, 'utf8');
    expect(savedConfig).not.toContain(scopedDriveToken);
    expect(savedConfig).not.toContain(finalizeDriveToken);
  });

  it('rejects server-side size mismatch and reports stored path without echoing credentials when finalize session fails', async () => {
    fetchMock
      .mockResolvedValueOnce(sessionResponse(['upload'], scopedDriveToken))
      .mockResolvedValueOnce(signResponse())
      .mockImplementationOnce(async (_url, init) => {
        await new Response(init?.body).arrayBuffer();
        return new Response(null, { status: 200 });
      })
      .mockResolvedValueOnce(sessionResponse(['upload'], finalizeDriveToken))
      .mockResolvedValueOnce(
        Response.json({
          message: 'Finalized',
          object: { path: drivePath, provider: 'r2', size: 999 },
        })
      );

    await expect(
      run('upload', file, '--workspace', 'internal')
    ).rejects.toThrow(/size mismatch/u);

    fetchMock
      .mockReset()
      .mockResolvedValueOnce(sessionResponse(['upload'], scopedDriveToken))
      .mockResolvedValueOnce(signResponse())
      .mockImplementationOnce(async (_url, init) => {
        await new Response(init?.body).arrayBuffer();
        return new Response(null, { status: 200 });
      })
      .mockResolvedValueOnce(
        Response.json({ message: finalizeDriveToken }, { status: 403 })
      );

    let caughtFinalizeSession: Error | null = null;
    try {
      await run('upload', file, '--workspace', 'internal');
    } catch (error) {
      caughtFinalizeSession = error as Error;
    }
    expect(caughtFinalizeSession?.message).toBe(
      `File stored at ${JSON.stringify(drivePath)}. Drive declined the CLI session (HTTP 403).`
    );
    expect(caughtFinalizeSession?.message).not.toContain(finalizeDriveToken);
    expect(caughtFinalizeSession?.message).not.toContain(scopedDriveToken);

    fetchMock
      .mockReset()
      .mockResolvedValueOnce(
        Response.json({ message: scopedDriveToken }, { status: 403 })
      );
    let caught: Error | null = null;
    try {
      await run('upload', file, '--workspace', 'internal');
    } catch (error) {
      caught = error as Error;
    }
    expect(caught?.message).toBe('Drive declined the CLI session (HTTP 403).');
    expect(caught?.message).not.toContain(scopedDriveToken);
  });
});

describe('ttr drive list and stat', () => {
  it('lists a workspace directory with a list-scoped drive session without printing any token', async () => {
    fetchMock
      .mockResolvedValueOnce(sessionResponse(['list']))
      .mockResolvedValueOnce(
        Response.json({
          data: [
            { name: 'workshops', id: null },
            { name: 'deck.pptx', id: 'obj-1', metadata: { size: 4096 } },
          ],
          pagination: { hasMore: false, limit: 20, offset: 0, total: 2 },
        })
      );

    const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    await run(
      'list',
      '--workspace',
      'internal',
      '--path',
      'workshops',
      '--limit',
      '20',
      '--json'
    );

    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      `${baseUrl}/api/v1/workspaces/internal/storage/cli-session`
    );
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
      operations: ['list'],
    });
    const listUrl = String(fetchMock.mock.calls[1]?.[0]);
    expect(listUrl).toContain(
      `${baseUrl}/api/v1/workspaces/${normalizedWsId}/storage/list`
    );
    expect(listUrl).toContain('path=workshops');
    expect(listUrl).toContain('limit=20');
    expect(
      new Headers(fetchMock.mock.calls[1]?.[1]?.headers).get('authorization')
    ).toBe(`Bearer ${scopedDriveToken}`);

    const out = stdout.mock.calls.map((c) => String(c[0])).join('');
    expect(JSON.parse(out)).toMatchObject({
      data: [{ name: 'workshops' }, { name: 'deck.pptx' }],
      pagination: { hasMore: false, limit: 20, offset: 0, total: 2 },
      path: 'workshops',
    });
    expect(out).not.toContain(scopedDriveToken);
    expect(out).not.toContain(operatorAccessToken);
  });

  it('stats a single Drive object with a stat-scoped drive session without printing any token', async () => {
    fetchMock
      .mockResolvedValueOnce(sessionResponse(['stat']))
      .mockResolvedValueOnce(
        Response.json({
          data: {
            contentType:
              'application/vnd.openxmlformats-officedocument.presentationml.presentation',
            path: drivePath,
            provider: 'r2',
            size: 12345,
            updatedAt: '2026-12-01T10:00:00.000Z',
          },
        })
      );

    const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    await run('stat', drivePath, '--workspace', 'internal', '--json');

    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
      operations: ['stat'],
    });
    const statUrl = String(fetchMock.mock.calls[1]?.[0]);
    expect(statUrl).toBe(
      `${baseUrl}/api/v1/workspaces/${normalizedWsId}/storage/stat?path=${encodeURIComponent(drivePath)}`
    );
    expect(
      new Headers(fetchMock.mock.calls[1]?.[1]?.headers).get('authorization')
    ).toBe(`Bearer ${scopedDriveToken}`);

    const out = stdout.mock.calls.map((c) => String(c[0])).join('');
    expect(JSON.parse(out)).toEqual({
      contentType:
        'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      path: drivePath,
      provider: 'r2',
      size: 12345,
      updatedAt: '2026-12-01T10:00:00.000Z',
    });
    expect(out).not.toContain(scopedDriveToken);
    expect(out).not.toContain(operatorAccessToken);
  });
});
