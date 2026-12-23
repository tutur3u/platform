import { createHash, randomBytes } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isExcludedDriveListingPath } from './drive-path-policy';
import {
  createWorkspaceStorageHeldUpload,
  finishWorkspaceStorageHeldUpload,
  HELD_UPLOAD_FOLDER,
  sweepWorkspaceStorageHeldUploads,
} from './workspace-storage-held-upload';

const mocks = vi.hoisted(() => ({ client: vi.fn(), config: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createDynamicAdminClient: mocks.client,
}));
vi.mock('./workspace-storage-provider-config', () => ({
  resolveWorkspaceStorageBackendConfig: mocks.config,
  resolveWorkspaceStorageConfig: mocks.config,
}));

const ws = '11111111-1111-4111-8111-111111111111';
const path = 'external-projects/custom/comics/chapter 1.pdf';
const target = `${ws}/${path}`;
const HOUR = 3_600_000;
const pdf = (size: number) => {
  const bytes = randomBytes(size);
  bytes.write('%PDF-1.7');
  return bytes;
};
const announce = (bytes: Buffer, contentType = 'application/pdf') => ({
  contentType,
  sha256: createHash('sha256').update(bytes).digest('base64'),
  size: bytes.length,
});

type Stored = {
  bytes: Buffer;
  contentType: string;
  createdAt: string;
  id: string;
  size: number;
};
/** Supabase Storage as this module sees it: `move` keeps the id and never overwrites. */
let files: Map<string, Stored>;
let limit: number;
let ids = 0;
let chunk = 64 * 1024;
/** Runs once, just before the named call. */
let before: Partial<Record<'move' | 'download' | 'info', () => void>>;
/** Runs after a folder was listed. */
let listed: (folder: string) => unknown;
let fail: Partial<
  Record<'info' | 'download' | 'move' | 'moveAnswer' | 'remove' | 'list', true>
>;
let claims: Record<string, unknown>;
const down = { data: null, error: { message: 'down', status: 500 } };
const decode = (key: string) => decodeURIComponent(key);

function put(key: string, bytes: Buffer, contentType = 'application/pdf') {
  if (files.has(key)) return false;
  files.set(key, {
    bytes,
    contentType,
    createdAt: new Date().toISOString(),
    id: `id-${++ids}`,
    size: bytes.length,
  });
  return true;
}
const once = (name: 'move' | 'download' | 'info') => {
  const run = before[name];
  delete before[name];
  run?.();
};
const bucket = {
  createSignedUploadUrl: vi.fn(async (key: string, options: object) => {
    const payload = Buffer.from(
      JSON.stringify({
        exp: Math.floor(Date.now() / 1000) + 7200,
        url: `workspaces/${key}`,
        ...options,
        ...claims,
      })
    ).toString('base64url');
    const token = `h.${payload}.s`;
    return {
      data: {
        path: key,
        signedUrl: `https://storage.test/object/upload/sign/workspaces/${key}?token=${token}`,
        token,
      },
      error: null,
    };
  }),
  download: vi.fn((key: string) => ({
    asStream: async () => {
      if (fail.download) return down;
      once('download');
      const { bytes } = files.get(decode(key))!;
      let at = 0;
      return {
        data: new ReadableStream<Uint8Array>({
          pull(controller) {
            if (at >= bytes.length) return controller.close();
            controller.enqueue(new Uint8Array(bytes.subarray(at, at + chunk)));
            at += chunk;
          },
        }),
        error: null,
      };
    },
  })),
  info: vi.fn(async (key: string) => {
    if (fail.info) return down;
    once('info');
    const file = files.get(decode(key));
    return file
      ? {
          data: { contentType: file.contentType, id: file.id, size: file.size },
          error: null,
        }
      : {
          data: null,
          error: {
            message: 'Object not found',
            status: 400,
            statusCode: '404',
          },
        };
  }),
  list: vi.fn(
    async (folder: string, options: { limit?: number; search?: string }) => {
      if (fail.list) return down;
      const seen = new Map<string, object>();
      for (const [key, file] of [...files].sort(([a], [b]) => (a < b ? -1 : 1)))
        if (key.startsWith(`${folder}/`)) {
          const [name = '', ...rest] = key.slice(folder.length + 1).split('/');
          if (options.search && !name.includes(options.search)) continue;
          seen.set(
            name,
            rest.length
              ? { id: null, name }
              : {
                  created_at: file.createdAt,
                  id: file.id,
                  metadata: { size: file.size },
                  name,
                }
          );
        }
      const data = [...seen.values()].slice(0, options.limit);
      listed(folder);
      return { data, error: null };
    }
  ),
  move: vi.fn(async (from: string, to: string) => {
    if (fail.move) return down;
    once('move');
    if (files.has(to))
      return {
        data: null,
        error: { message: 'The resource already exists', status: 409 },
      };
    files.set(to, files.get(from)!);
    files.delete(from);
    return fail.moveAnswer ? down : { data: {}, error: null };
  }),
  remove: vi.fn(async (keys: string[]) => {
    if (fail.remove) return down;
    for (const key of keys) files.delete(key);
    return { data: [], error: null };
  }),
};

const heldKey = (id: string) => `${ws}/${HELD_UPLOAD_FOLDER}/${id}`;
async function upload(bytes: Buffer, type?: string, at = path) {
  const { uploadId } = await createWorkspaceStorageHeldUpload(ws, at, {
    contentType: type ?? 'application/pdf',
    size: bytes.length,
  });
  put(heldKey(uploadId), bytes, type);
  return uploadId;
}
const finish = (id: string, bytes: Buffer, type?: string, at = path) =>
  finishWorkspaceStorageHeldUpload(ws, at, id, announce(bytes, type));
let errors: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-23T05:00:00Z'), toFake: ['Date'] });
  files = new Map();
  limit = 200 * 1024 * 1024;
  chunk = 64 * 1024;
  before = {};
  listed = () => undefined;
  fail = {};
  claims = {};
  mocks.config.mockResolvedValue({ provider: 'supabase' });
  mocks.client.mockResolvedValue({
    rpc: async () => ({ data: limit, error: null }),
    storage: { from: () => bucket },
  });
  errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe('held upload link', () => {
  it('points at a new private name and never at the real path', async () => {
    const link = await createWorkspaceStorageHeldUpload(ws, path, {
      contentType: 'application/pdf',
      size: 5,
    });
    expect(link.uploadId).toMatch(/^1798002000000-[0-9a-f-]{36}$/u);
    expect(new URL(link.signedUrl).pathname).toBe(
      `/object/upload/sign/workspaces/${heldKey(link.uploadId)}`
    );
    expect(link.headers).toEqual({ 'Content-Type': 'application/pdf' });
    expect(bucket.createSignedUploadUrl).toHaveBeenCalledExactlyOnceWith(
      heldKey(link.uploadId),
      { upsert: false }
    );
  });

  it('uses a folder that Drive and the project listing cannot open', () => {
    for (const folder of [HELD_UPLOAD_FOLDER, '.TUTURUUU/drive-holding/x'])
      for (const root of [undefined, 'external-projects'] as const)
        expect(isExcludedDriveListingPath(ws, folder, root)).toBe(true);
  });

  it.each([
    { upsert: true },
    { url: `workspaces/${target}` },
    { exp: Math.floor(Date.now() / 1000) + 10 * 24 * 3600 },
    { exp: undefined },
  ])('is not handed out when its token says %j', async (delta) => {
    claims = delta;
    await expect(
      createWorkspaceStorageHeldUpload(ws, path, {
        contentType: 'application/pdf',
        size: 5,
      })
    ).rejects.toMatchObject({ status: 503 });
  });

  it('is refused for a taken name, a full workspace, a bad path or R2', async () => {
    const ask = (at = path, size = 10) =>
      createWorkspaceStorageHeldUpload(ws, at, {
        contentType: 'application/pdf',
        size,
      });
    await expect(ask('a/../b.pdf')).rejects.toMatchObject({ status: 400 });
    put(target, pdf(10));
    await expect(ask()).rejects.toMatchObject({ status: 409 });
    // A file waiting in the holding area takes space too.
    put(heldKey('x'), pdf(100));
    limit = 119;
    await expect(ask('b.pdf')).rejects.toMatchObject({ status: 413 });
    limit = 120;
    await expect(ask('b.pdf')).resolves.toBeTruthy();
    mocks.config.mockResolvedValue({ provider: 'r2' });
    await expect(ask('b.pdf')).rejects.toMatchObject({ status: 503 });
  });
});

describe('finishing a held upload', () => {
  it('moves the announced file, and says so again when asked twice', async () => {
    const bytes = pdf(200_000);
    const id = await upload(bytes);
    expect(await finish(id, bytes)).toBe('stored');
    expect([...files.keys()]).toEqual([target]);
    expect(await finish(id, bytes)).toBe('stored');
    expect(bucket.move).toHaveBeenCalledOnce();
  });

  it.each([
    ['image/png', '89504e470d0a1a0a'],
    ['image/jpeg', 'ffd8ff'],
    ['image/webp', Buffer.from('RIFF0000WEBP').toString('hex')],
  ])(
    'recognises %s by its first bytes, in pieces of any size',
    async (type, start) => {
      chunk = 1;
      const bytes = Buffer.concat([Buffer.from(start, 'hex'), randomBytes(20)]);
      expect(await finish(await upload(bytes, type), bytes, type)).toBe(
        'stored'
      );
      files.clear();
      const wrong = Buffer.concat([Buffer.from('<html>'), randomBytes(20)]);
      expect(await finish(await upload(wrong, type), wrong, type)).toBe(
        'different'
      );
      expect(files.size).toBe(0);
    }
  );

  it('deletes another file without reading it when the size or type differs', async () => {
    const bytes = pdf(100);
    const long = await upload(bytes);
    files.get(heldKey(long))!.size = 101;
    expect(await finish(long, bytes)).toBe('different');
    const other = await upload(bytes);
    files.get(heldKey(other))!.contentType = 'text/html';
    expect(await finish(other, bytes)).toBe('different');
    expect(files.size).toBe(0);
    expect(bucket.download).not.toHaveBeenCalled();
  });

  it('deletes a file of the right size with other content', async () => {
    const id = await upload(pdf(100));
    expect(await finish(id, pdf(100))).toBe('different');
    expect(files.size).toBe(0);
  });

  it('stops reading a body that is longer than announced', async () => {
    const id = await upload(pdf(1_000_000));
    files.get(heldKey(id))!.size = 100;
    expect(await finish(id, pdf(100))).toBe('different');
    expect(files.size).toBe(0);
  });

  it('keeps the held file when storage gives no clear answer', async () => {
    const bytes = pdf(100);
    const id = await upload(bytes);
    for (const step of ['info', 'download', 'move'] as const) {
      fail = { [step]: true };
      await expect(finish(id, bytes)).rejects.toMatchObject({ status: 503 });
      expect(files.has(heldKey(id))).toBe(true);
    }
    // A download that broke off is no proof of a wrong file either.
    fail = {};
    files.get(heldKey(id))!.bytes = bytes.subarray(0, 50);
    await expect(finish(id, bytes)).rejects.toMatchObject({ status: 503 });
    expect(files.has(heldKey(id))).toBe(true);
  });

  it('settles a move whose answer was lost', async () => {
    const bytes = pdf(100);
    const id = await upload(bytes);
    fail = { moveAnswer: true };
    expect(await finish(id, bytes)).toBe('stored');
    expect([...files.keys()]).toEqual([target]);
  });

  it('never replaces a file that took the name meanwhile', async () => {
    const bytes = pdf(100);
    const first = pdf(70);
    const id = await upload(bytes);
    before.move = () => put(target, first);
    expect(await finish(id, bytes)).toBe('exists');
    expect(files.get(target)!.bytes).toBe(first);
    expect(files.size).toBe(1);
    expect(await finish(id, bytes)).toBe('exists');
  });

  it('deletes a file swapped in between the check and the move', async () => {
    const bytes = pdf(100);
    const id = await upload(bytes);
    before.move = () => {
      files.delete(heldKey(id));
      put(heldKey(id), pdf(100));
    };
    await expect(finish(id, bytes)).rejects.toMatchObject({ status: 503 });
    expect(files.size).toBe(0);
  });

  it('lets at most one of two uploads through when only one fits', async () => {
    const [a, b] = [pdf(100), pdf(100)];
    limit = 150;
    // Both links are given while nothing is stored yet.
    const links = await Promise.all(
      ['a.pdf', 'b.pdf'].map((at) =>
        createWorkspaceStorageHeldUpload(ws, at, {
          contentType: 'application/pdf',
          size: 100,
        })
      )
    );
    put(heldKey(links[0]!.uploadId), a);
    put(heldKey(links[1]!.uploadId), b);
    const results = await Promise.allSettled([
      finish(links[0]!.uploadId, a, undefined, 'a.pdf'),
      finish(links[1]!.uploadId, b, undefined, 'b.pdf'),
    ]);
    const stored = results.filter(
      (result) => result.status === 'fulfilled' && result.value === 'stored'
    );
    expect(stored.length).toBeLessThanOrEqual(1);
    const kept = [...files.values()].reduce((sum, { size }) => sum + size, 0);
    expect(kept).toBeLessThanOrEqual(limit);
    expect([...files.keys()].some((key) => key.includes('drive-holding'))).toBe(
      false
    );
  });

  it.each([
    ['before anything is listed', null],
    ['after the holding folder is listed', `${ws}/${HELD_UPLOAD_FOLDER}`],
    ['after its new folder is listed', `${ws}/a`],
  ])('counts another upload that moves %s', async (_name, after) => {
    const [a, b] = [pdf(100), pdf(100)];
    put(`${ws}/a/old.pdf`, pdf(10));
    const idA = await upload(a, undefined, 'a/new.pdf');
    const idB = await upload(b, undefined, 'b.pdf');
    limit = 160;
    const moveA = () => {
      files.set(`${ws}/a/new.pdf`, files.get(heldKey(idA))!);
      files.delete(heldKey(idA));
    };
    if (after === null) before.download = moveA;
    listed = (folder) => folder === after && moveA();
    await expect(finish(idB, b, undefined, 'b.pdf')).rejects.toMatchObject({
      status: 413,
    });
    expect([...files.keys()]).toEqual([`${ws}/a/old.pdf`, `${ws}/a/new.pdf`]);
  });

  it('counts an upload once when it moves while it is counted', async () => {
    const a = pdf(100);
    const idA = await upload(a, undefined, 'a.pdf');
    const b = pdf(40);
    const idB = await upload(b, undefined, 'b.pdf');
    limit = 150;
    listed = (folder) => {
      if (!folder.endsWith('/drive-holding') || !files.has(heldKey(idA)))
        return;
      files.set(`${ws}/a.pdf`, files.get(heldKey(idA))!);
      files.delete(heldKey(idA));
    };
    expect(await finish(idB, b, undefined, 'b.pdf')).toBe('stored');
  });

  it('says stored, not full, when another call already moved the file', async () => {
    const bytes = pdf(100);
    const id = await upload(bytes);
    limit = 99;
    before.download = () =>
      void Promise.resolve().then(() => {
        files.set(target, files.get(heldKey(id))!);
        files.delete(heldKey(id));
      });
    expect(await finish(id, bytes)).toBe('stored');
    expect([...files.keys()]).toEqual([target]);
    expect(bucket.remove).not.toHaveBeenCalled();
  });

  it('keeps the held file when the space limit cannot be read', async () => {
    const bytes = pdf(100);
    const id = await upload(bytes);
    const client = await mocks.client();
    mocks.client.mockResolvedValue({
      ...client,
      rpc: async () => ({ data: null, error: { message: 'down' } }),
    });
    await expect(finish(id, bytes)).rejects.toMatchObject({ status: 503 });
    expect(files.has(heldKey(id))).toBe(true);
    mocks.client.mockResolvedValue(client);
    expect(await finish(id, bytes)).toBe('stored');
  });

  it('accepted: removes a new file that took the name right after the move', async () => {
    const bytes = pdf(100);
    const id = await upload(bytes);
    // Another id at the target cannot be told from a held file swapped before the move.
    before.move = () => {
      before.info = () => {
        files.delete(target);
        put(target, pdf(60));
      };
    };
    await expect(finish(id, bytes)).rejects.toMatchObject({ status: 503 });
    expect(files.size).toBe(0);
  });

  it("never deletes somebody's new version of the file it just moved", async () => {
    const bytes = pdf(100);
    const newer = pdf(60);
    const id = await upload(bytes);
    // An overwrite keeps the object's id.
    before.move = () => {
      before.info = () =>
        Object.assign(files.get(target)!, { bytes: newer, size: 60 });
    };
    await expect(finish(id, bytes)).rejects.toMatchObject({ status: 503 });
    expect(files.get(target)!.bytes).toBe(newer);
    expect(bucket.remove).not.toHaveBeenCalled();
  });

  it('refuses a full workspace, an unknown id, an old link and R2', async () => {
    const bytes = pdf(100);
    const id = await upload(bytes);
    expect(
      await finish(id.replace(/.$/u, id.endsWith('0') ? '1' : '0'), bytes)
    ).toBe('missing');
    for (const bad of ['', 'x', `../${id}`, `${id}/x`, `${id}\n`])
      await expect(finish(bad, bytes)).rejects.toMatchObject({ status: 400 });
    mocks.config.mockResolvedValueOnce({ provider: 'r2' });
    await expect(finish(id, bytes)).rejects.toMatchObject({ status: 503 });
    vi.setSystemTime(Date.now() + 2 * HOUR + 11 * 60_000);
    expect(await finish(id, bytes)).toBe('missing');
    expect(files.has(heldKey(id))).toBe(true);
    vi.setSystemTime(Date.now() - 2 * HOUR);
    limit = 99;
    await expect(finish(id, bytes)).rejects.toMatchObject({ status: 413 });
    expect(files.size).toBe(0);
  });
});

describe('clean-up of the holding area', () => {
  it('deletes only its own files, and only when their link is dead', async () => {
    const old = await upload(pdf(10));
    const elsewhere = [
      target,
      `${ws}/${HELD_UPLOAD_FOLDER}/notes.txt`,
      `${ws}/${HELD_UPLOAD_FOLDER}/${old}/inner`.replace(
        old,
        `1${old.slice(1, 13)}-dir`
      ),
      `${ws}/.tuturuuu/${old}`,
      `${ws.replace(/^1/u, '2')}/${HELD_UPLOAD_FOLDER}/${old}`,
    ];
    for (const key of elsewhere) put(key, pdf(10));
    vi.setSystemTime(Date.now() + 3 * HOUR);
    expect(await sweepWorkspaceStorageHeldUploads(ws)).toBe(0);
    vi.setSystemTime(Date.now() + 1);
    const fresh = await upload(pdf(10), undefined, 'c.pdf');
    expect(await sweepWorkspaceStorageHeldUploads(ws)).toBe(1);
    expect(bucket.remove).toHaveBeenCalledExactlyOnceWith([heldKey(old)]);
    expect([...files.keys()].sort()).toEqual(
      [...elsewhere, heldKey(fresh)].sort()
    );
  });

  it('leaves a file alone for an hour after a slow upload ended', async () => {
    const id = await upload(pdf(10));
    vi.setSystemTime(Date.now() + 4 * HOUR);
    files.get(heldKey(id))!.createdAt = new Date(
      Date.now() - HOUR + 1000
    ).toISOString();
    expect(await sweepWorkspaceStorageHeldUploads(ws)).toBe(0);
    vi.setSystemTime(Date.now() + 2000);
    expect(await sweepWorkspaceStorageHeldUploads(ws)).toBe(1);
  });

  it('logs a failure with its reason but no file name, and never throws', async () => {
    const id = await upload(pdf(10));
    vi.setSystemTime(Date.now() + 4 * HOUR);
    for (const step of ['list', 'remove'] as const) {
      fail = { [step]: true };
      expect(await sweepWorkspaceStorageHeldUploads(ws)).toBe(0);
    }
    mocks.client.mockRejectedValueOnce(new Error('SECRET'));
    expect(await sweepWorkspaceStorageHeldUploads(ws)).toBe(0);
    expect(errors).toHaveBeenCalledTimes(3);
    expect(JSON.stringify(errors.mock.calls)).not.toMatch(
      new RegExp(`${id}|SECRET`, 'u')
    );
    for (const [, note] of errors.mock.calls)
      expect(note).toMatchObject({
        reason: { name: expect.any(String) },
        wsId: ws,
      });
  });
});
