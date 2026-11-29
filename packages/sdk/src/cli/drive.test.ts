import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runDelegatedCommand } from './delegated-commands';

const baseUrl = 'https://platform.example.test';
const signedUrl =
  'https://storage.example.test/signed?signature=fixture-signed';
const drivePath = 'workshops/signed-workshop.pptx';
const uploadId = '11ecface-75ba-4dd7-8891-92b4217c8f1f';
const fileBytes = new Uint8Array([0, 6, 101, 255, 10, 42]);
const fetchMock = vi.fn<typeof fetch>();
let directory: string;
let file: string;

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'ttr-drive-'));
  file = join(directory, 'EduFest-2026-Workshop4-vi.pptx');
  const config = join(directory, 'config.json');
  await writeFile(file, fileBytes);
  await writeFile(
    config,
    JSON.stringify({
      baseUrl,
      session: {
        accessToken: 'fixture-access',
        refreshToken: 'fixture-refresh',
      },
    })
  );
  vi.stubEnv('TUTURUUU_CONFIG', config);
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
  it('shows help and rejects missing arguments, extra files and unknown flags before issuing requests', async () => {
    const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    await run('upload', '--help');
    expect(stdout.mock.calls[0]?.[0]).toContain('ttr drive upload --workspace');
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
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('signs, sends the exact bytes with signed headers, and finalizes the returned path', async () => {
    fetchMock
      .mockResolvedValueOnce(signResponse())
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      .mockResolvedValueOnce(Response.json({ message: 'Finalized' }));
    const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    await run(
      'upload',
      '--workspace',
      'internal',
      '--path',
      'workshops',
      '--name',
      'workshop.pptx',
      file,
      '--json'
    );

    const base = `${baseUrl}/api/v1/workspaces/internal/storage`;
    expect(
      fetchMock.mock.calls.map(([url, init]) => [String(url), init?.method])
    ).toEqual([
      [`${base}/upload-url`, 'POST'],
      [signedUrl, 'PUT'],
      [`${base}/finalize-upload`, 'POST'],
    ]);
    const sign = fetchMock.mock.calls[0]?.[1];
    const put = fetchMock.mock.calls[1]?.[1];
    const finalize = fetchMock.mock.calls[2]?.[1];
    expect(new Headers(sign?.headers).get('authorization')).toBe(
      'Bearer fixture-access'
    );
    expect(JSON.parse(String(sign?.body))).toEqual({
      filename: 'workshop.pptx',
      path: 'workshops',
      size: fileBytes.byteLength,
      contentType: 'application/octet-stream',
    });
    expect(put?.redirect).toBe('error');
    expect(new Headers(put?.headers).get('authorization')).toBeNull();
    expect(new Headers(put?.headers).get('x-upload-header')).toBe(
      'fixture-header'
    );
    expect(new Headers(put?.headers).get('content-type')).toBe(
      'application/octet-stream'
    );
    expect(put?.body).toEqual(fileBytes);
    expect(new Headers(finalize?.headers).get('authorization')).toBe(
      'Bearer fixture-access'
    );
    expect(JSON.parse(String(finalize?.body))).toEqual({
      path: drivePath,
      uploadId,
    });
    expect(new Headers(put?.headers).has('uploadId')).toBe(false);
    expect(JSON.parse(String(stdout.mock.calls[0]?.[0]))).toEqual({
      path: drivePath,
      size: fileBytes.byteLength,
      sha256: createHash('sha256').update(fileBytes).digest('hex'),
    });
  });

  it('requires an upload intent before sending file bytes', async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json({ signedUrl, path: drivePath })
    );
    await expect(
      run('upload', '--workspace', 'internal', file)
    ).rejects.toThrow('Drive did not issue an upload intent.');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('uses the local basename and Drive root by default and stops if storage rejects the PUT', async () => {
    fetchMock
      .mockResolvedValueOnce(signResponse())
      .mockResolvedValueOnce(new Response(signedUrl, { status: 403 }));
    const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    await expect(run('upload', '--workspace=internal', file)).rejects.toThrow(
      /^Drive storage rejected the upload \(HTTP 403\)\.$/u
    );
    expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
      filename: 'EduFest-2026-Workshop4-vi.pptx',
      size: fileBytes.byteLength,
      contentType: 'application/octet-stream',
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(stdout).not.toHaveBeenCalled();
  });

  it('reports the stored path when finalization fails without echoing upstream credentials', async () => {
    fetchMock
      .mockResolvedValueOnce(signResponse())
      .mockResolvedValueOnce(new Response(null, { status: 200 }))
      .mockResolvedValueOnce(
        Response.json({ message: signedUrl }, { status: 500 })
      );
    const stdout = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    await expect(
      run('upload', '--workspace', 'internal', file)
    ).rejects.toThrow(
      'File stored at "workshops/signed-workshop.pptx". Drive finalization failed (HTTP 500).'
    );
    expect(stdout).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
