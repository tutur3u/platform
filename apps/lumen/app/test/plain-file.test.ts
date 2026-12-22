import { afterEach, expect, test } from 'bun:test';
import { closeSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { digest, readReceipt } from '../src/desktop/receipt';
import { errorCode, openPlain } from '../src/secrets/plain-file';

const unix = process.platform === 'win32' ? test.skip : test;
const roots: string[] = [];
const temporary = () => {
  const root = mkdtempSync(join(tmpdir(), 'lumen-plain-'));
  roots.push(root);
  return root;
};
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
const codeOf = (run: () => unknown) => {
  try { run(); } catch (error) { return errorCode(error); }
  return 'none';
};
const spec = { home: '/h', bun: '/b', repo: '/r', port: 0, keychainOff: true };
const receipt = (path: string) => () => readReceipt(path, '/t', spec, false);

unix('a link to a file, a folder or nothing is refused as a link', () => {
  const root = temporary();
  writeFileSync(join(root, 'file'), 'text');
  mkdirSync(join(root, 'folder'));
  for (const target of ['file', 'folder', 'nothing']) {
    const link = join(root, `to-${target}`);
    symlinkSync(join(root, target), link);
    expect(codeOf(() => openPlain(link))).toBe('ELOOP');
    expect(() => digest(link)).toThrow('desktop_conflict');
    expect(receipt(link)).toThrow('desktop_conflict');
  }
  const file = openPlain(join(root, 'file'));
  expect(readFileSync(file, 'utf8')).toBe('text');
  closeSync(file);
});

unix('a missing record is absent, and a folder, a pipe or a socket in its place is a conflict', async () => {
  const root = temporary();
  expect(receipt(join(root, 'missing'))()).toBeUndefined();
  expect(codeOf(() => digest(join(root, 'missing')))).toBe('ENOENT');
  expect(receipt(root)).toThrow('desktop_conflict');
  const pipe = join(root, 'pipe');
  expect(Bun.spawnSync(['mkfifo', pipe]).exitCode).toBe(0);
  const socket = join(root, 's');
  const server = createServer();
  await new Promise<void>((done) => server.listen(socket, done));
  try {
    for (const path of [pipe, socket]) {
      expect(() => digest(path)).toThrow('desktop_conflict');
      expect(receipt(path)).toThrow('desktop_conflict');
    }
  } finally {
    await new Promise((done) => server.close(done));
  }
});

unix('a deep folder holds no descriptor for each level', () => {
  const root = temporary();
  mkdirSync(join(root, ...Array.from({ length: 200 }, () => 'd')), { recursive: true });
  const open = () => readdirSync('/dev/fd').length;
  const before = open();
  expect(digest(root)).toMatch(/^[a-f0-9]{64}$/);
  expect(open()).toBe(before);
});
