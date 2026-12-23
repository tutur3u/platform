import { expect, test } from 'bun:test';
import { mkdirSync, readdirSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { memoryKeychain, temporaryHome } from './helpers';

test('a start removes only uploads that were given up more than a day ago', () => {
  const { home, cleanup } = temporaryHome();
  const uploads = join(home, 'uploads');
  mkdirSync(uploads, { mode: 0o700 });
  const hours = (n: number) => new Date(Date.now() - n * 3_600_000);
  const add = (name: string, age: number) => { writeFileSync(join(uploads, name), name); utimesSync(join(uploads, name), hours(age), hours(age)); };
  const id = () => crypto.randomUUID();
  const left = `${id()}.part`, going = `${id()}.part`, zip = `${id()}.zip`, link = `${id()}.part`, folder = `${id()}.part`;
  add(left, 25);
  add(going, 23);
  add(zip, 900);
  add('report.part', 900);
  add(`${id()}.part.txt`, 900);
  const outside = join(home, 'outside.txt');
  writeFileSync(outside, 'mine');
  if (process.platform !== 'win32') symlinkSync(outside, join(uploads, link));
  mkdirSync(join(uploads, folder));
  utimesSync(join(uploads, folder), hours(900), hours(900));
  const before = readdirSync(uploads);
  // A command opens the same data without background work, and removes nothing.
  openApp(home, { keychain: memoryKeychain(), logsPath: ':memory:' }).close();
  expect(readdirSync(uploads)).toEqual(before);
  const app = openApp(home, { keychain: memoryKeychain(), logsPath: ':memory:', autopilot: true });
  try {
    expect(readdirSync(uploads).sort()).toEqual(before.filter((name) => name !== left).sort());
    expect(readFileSync(outside, 'utf8')).toBe('mine');
  } finally { app.close(); cleanup(); }
});
