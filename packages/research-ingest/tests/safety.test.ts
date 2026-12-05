import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync, zipSync } from 'fflate';
import { expect, test } from 'vitest';
import { zip } from '@tuturuuu/research-generator';
import {
  defaultIngestLimits,
  flattenIngested,
  ingestFile,
  IngestRun,
  listZip,
  readZipEntry,
  safeMemberName,
} from '../src';
import { walkFiles } from '../src/node';
import { setup } from './helpers';

const text = (value: string) => new TextEncoder().encode(value);

function tar(
  entries: { name: string; data?: Uint8Array; type?: string; link?: string }[]
): Uint8Array {
  const blocks: Uint8Array[] = [];
  for (const entry of entries) {
    const header = new Uint8Array(512);
    header.set(text(entry.name.slice(0, 100)), 0);
    const size = entry.data?.length ?? 0;
    header.set(text(size.toString(8).padStart(11, '0')), 124);
    header[156] = (entry.type ?? '0').charCodeAt(0);
    if (entry.link) header.set(text(entry.link), 157);
    header.set(text('ustar'), 257);
    blocks.push(header);
    if (entry.data) {
      const padded = new Uint8Array(Math.ceil(size / 512) * 512);
      padded.set(entry.data);
      blocks.push(padded);
    }
  }
  blocks.push(new Uint8Array(1024));
  const out = new Uint8Array(
    blocks.reduce((sum, block) => sum + block.length, 0)
  );
  let offset = 0;
  for (const block of blocks) {
    out.set(block, offset);
    offset += block.length;
  }
  return out;
}

test('member names that escape the archive are rewritten and flagged', () => {
  expect(safeMemberName('../../etc/passwd')).toEqual({
    name: '_unsafe/passwd',
    unsafe: true,
  });
  expect(safeMemberName('/abs/key.pem')).toEqual({
    name: '_unsafe/key.pem',
    unsafe: true,
  });
  expect(safeMemberName('C:\\Windows\\win.ini')).toEqual({
    name: '_unsafe/win.ini',
    unsafe: true,
  });
  expect(safeMemberName('ok/./nested//file.txt')).toEqual({
    name: 'ok/nested/file.txt',
    unsafe: false,
  });
});

test('a zip bomb stops at the entry cap even when the directory under-reports the size', async () => {
  const limits = { ...defaultIngestLimits, maxEntryBytes: 1024 * 1024 };
  const bomb = zipSync(
    { 'zeros.bin': new Uint8Array(8 * 1024 * 1024) },
    { level: 9 }
  );
  const entry = listZip(bomb, limits)[0];
  expect(entry).toBeDefined();
  expect(() =>
    readZipEntry(bomb, { ...entry!, declaredSize: 10 }, limits)
  ).toThrow('Decompressed size exceeds');
  const env = await setup();
  const result = await ingestFile(
    { projectId: 'p', name: 'bomb.zip', bytes: bomb },
    env,
    { limits: { maxEntryBytes: 1024 * 1024 } }
  );
  expect(result).toMatchObject({ status: 'partial', children: [] });
  expect(result.warnings).toContain('members-skipped');
  expect(result.documentId).toBeDefined();
});

test('the expansion ratio cap applies below the size cap', () => {
  const limits = { ...defaultIngestLimits, maxExpansionRatio: 2 };
  const bomb = zipSync(
    { 'zeros.bin': new Uint8Array(4 * 1024 * 1024) },
    { level: 9 }
  );
  expect(() => readZipEntry(bomb, listZip(bomb, limits)[0]!, limits)).toThrow(
    'Decompressed size exceeds'
  );
});

test('archives inside archives stop at the depth cap while every outer layer is kept', async () => {
  let bytes: Uint8Array = text('innermost evidence');
  let name = 'evidence.txt';
  for (let depth = 0; depth < 6; depth++) {
    bytes = zip({ [name]: bytes });
    name = `layer-${depth}.zip`;
  }
  const env = await setup();
  const result = await ingestFile({ projectId: 'p', name, bytes }, env, {
    limits: { maxDepth: 3 },
  });
  const all = flattenIngested([result]);
  expect(all.filter((entry) => entry.documentId)).toHaveLength(4);
  const rejected = all.filter((entry) => entry.status === 'rejected');
  expect(rejected).toHaveLength(1);
  expect(rejected[0]?.warnings).toEqual(['limit:maxDepth']);
});

test('entry count, run file and run byte caps are enforced', async () => {
  const many: Record<string, Uint8Array> = {};
  for (let index = 0; index < 30; index++)
    many[`f${index}.txt`] = text(`file ${index}`);
  const env = await setup();
  const capped = await ingestFile(
    { projectId: 'p', name: 'many.zip', bytes: zip(many) },
    env,
    { limits: { maxArchiveEntries: 10 } }
  );
  expect(capped.status).toBe('unreadable');
  expect(capped.warnings).toContain('limit:maxArchiveEntries');

  const run = new IngestRun(env, { limits: { maxRunFiles: 5 } });
  const result = await run.ingest({
    projectId: 'p',
    name: 'many.zip',
    bytes: zip(many),
  });
  const all = flattenIngested([result]);
  expect(all.filter((entry) => entry.documentId)).toHaveLength(5);
  expect(
    all
      .filter((entry) => entry.status === 'rejected')
      .every((entry) => entry.warnings[0] === 'limit:maxRunFiles')
  ).toBe(true);
  expect(run.usage.files).toBe(5);

  const big = await ingestFile(
    { projectId: 'p', name: 'big.txt', bytes: new Uint8Array(2048).fill(65) },
    env,
    { limits: { maxFileBytes: 1024 } }
  );
  expect(big).toMatchObject({
    status: 'rejected',
    warnings: ['limit:maxFileBytes'],
  });
});

test('tar members are read, links are recorded but never followed, unsafe names are flagged', async () => {
  const bytes = tar([
    { name: 'docs/a.txt', data: text('alpha') },
    { name: '../outside.txt', data: text('beta') },
    { name: 'link', type: '2', link: '/etc/passwd' },
  ]);
  const env = await setup();
  const result = await ingestFile(
    { projectId: 'p', name: 'bundle.tar', bytes },
    env
  );
  expect(result.detected?.format).toBe('tar');
  expect(result.children.map((child) => child.path)).toEqual([
    'bundle.tar!/docs/a.txt',
    'bundle.tar!/_unsafe/outside.txt',
  ]);
  expect(result.children[1]?.unsafeName).toBe('../outside.txt');
  expect(result.status).toBe('partial');
});

test('gzip expands through the same caps and recurses into the tar inside', async () => {
  const env = await setup();
  const tgz = gzipSync(tar([{ name: 'inner.csv', data: text('a,b\n1,2\n') }]));
  const result = await ingestFile(
    { projectId: 'p', name: 'data.tar.gz', bytes: tgz },
    env
  );
  expect(
    flattenIngested([result]).map(
      (entry) => `${entry.path}:${entry.detected?.format}`
    )
  ).toEqual([
    'data.tar.gz:gzip',
    'data.tar.gz!/data.tar:tar',
    'data.tar.gz!/data.tar!/inner.csv:csv',
  ]);
  const bomb = gzipSync(new Uint8Array(4 * 1024 * 1024), { level: 9 });
  const refused = await ingestFile(
    { projectId: 'p', name: 'zeros.gz', bytes: bomb },
    env,
    { limits: { maxEntryBytes: 1024 * 1024 } }
  );
  expect(refused).toMatchObject({ status: 'unreadable', flag: 'unreadable' });
  expect(refused.warnings).toContain('limit:maxEntryBytes');
});

test('encrypted zip members are skipped and the archive is kept', async () => {
  const bytes = zip({ 'secret.txt': text('hidden') });
  // Set the encryption flag in the local and central headers.
  const patched = bytes.slice();
  for (let offset = 0; offset < patched.length - 4; offset++) {
    const signature =
      patched[offset]! |
      (patched[offset + 1]! << 8) |
      (patched[offset + 2]! << 16) |
      (patched[offset + 3]! << 24);
    if (signature === 0x04034b50) patched[offset + 6]! |= 1;
    if (signature === 0x02014b50) patched[offset + 8]! |= 1;
  }
  const env = await setup();
  const result = await ingestFile(
    { projectId: 'p', name: 'locked.zip', bytes: patched },
    env
  );
  expect(result).toMatchObject({ status: 'partial', children: [] });
  expect(result.documentId).toBeDefined();
});

test('control characters in member names are flagged and replaced', () => {
  expect(safeMemberName('docs/re\u0007port\u001b.txt')).toEqual({
    name: '_unsafe/re_port_.txt',
    unsafe: true,
  });
  expect(safeMemberName('a\u0000b/c\nd.txt')).toEqual({
    name: '_unsafe/c_d.txt',
    unsafe: true,
  });
  expect(safeMemberName('plain/tab-free name.txt').unsafe).toBe(false);
});

test('an archive whose members together expand past four entry caps stops the archive', async () => {
  const members: Record<string, Uint8Array> = {};
  for (let index = 0; index < 5; index++)
    members[`part-${index}.bin`] = new Uint8Array(900).fill(65 + index);
  const env = await setup();
  const result = await ingestFile(
    {
      projectId: 'p',
      name: 'parts.zip',
      bytes: zipSync(members, { level: 0 }),
    },
    env,
    { limits: { maxEntryBytes: 1000 } }
  );
  expect(result.status).toBe('unreadable');
  expect(result.warnings).toContain('limit:maxRunBytes');
  expect(result.children).toEqual([]);

  const fits = await ingestFile(
    {
      projectId: 'p',
      name: 'fits.zip',
      bytes: zipSync(
        { 'a.bin': members['part-0.bin']!, 'b.bin': members['part-1.bin']! },
        { level: 0 }
      ),
    },
    env,
    { limits: { maxEntryBytes: 1000 } }
  );
  expect(fits.children).toHaveLength(2);
});

test('a tar member larger than the entry cap is refused before it is read', async () => {
  const env = await setup();
  const result = await ingestFile(
    {
      projectId: 'p',
      name: 'big.tar',
      bytes: tar([
        { name: 'small.txt', data: text('ok') },
        { name: 'huge.bin', data: new Uint8Array(2048).fill(66) },
      ]),
    },
    env,
    { limits: { maxEntryBytes: 1024 } }
  );
  expect(result.status).toBe('unreadable');
  expect(result.warnings).toContain('limit:maxEntryBytes');
  expect(result.children).toEqual([]);
});

test('walking an ingest directory reports symlinks and never follows them', async () => {
  const base = await mkdtemp(join(tmpdir(), 'research-walk-'));
  try {
    const root = join(base, 'input');
    const outside = join(base, 'outside');
    await mkdir(join(root, 'docs'), { recursive: true });
    await mkdir(outside);
    await writeFile(join(root, 'docs', 'a.txt'), 'alpha');
    await writeFile(join(outside, 'secret.txt'), 'never read');
    await symlink(
      join(outside, 'secret.txt'),
      join(root, 'docs', 'secret.txt')
    );
    await symlink(outside, join(root, 'linked-dir'));
    const walked = await walkFiles(root, 100);
    expect(walked.files.map((file) => file.name)).toEqual(['docs/a.txt']);
    expect(walked.skipped.sort()).toEqual([
      'docs/secret.txt (symlink)',
      'linked-dir (symlink)',
    ]);
    await expect(
      walkFiles(join(root, 'docs', 'secret.txt'), 100)
    ).rejects.toThrow();
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});
