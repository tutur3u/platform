import { appendFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { OnlineOptions } from './online.ts';

const MOST_BYTES = 256 * 1_024;
const WAIT_MS = 2_000;

/**
 * How long the website took, in a file of the app for trying things out. A line
 * has the time, the name of our own question and two numbers: nothing about an
 * account, a workspace or an entry.
 */
export function speedFile(folder: string): NonNullable<OnlineOptions['timed']> {
  const path = join(folder, 'places-speed.txt');
  let lines: string[] = [];
  let timer: NodeJS.Timeout | null = null;
  const write = async () => {
    timer = null;
    const text = lines.join('');
    lines = [];
    const size = await stat(path).then(
      (one) => one.size,
      () => 0
    );
    const put = size > MOST_BYTES ? writeFile : appendFile;
    await put(path, text, { mode: 0o600 });
  };
  return (question, signIn, answer) => {
    const [first, second] = [signIn, answer].map(Math.round);
    lines.push(
      `${new Date().toISOString()} ${question} sign-in ${first} answer ${second}\n`
    );
    timer ??= setTimeout(() => void write().catch(() => {}), WAIT_MS);
    timer.unref();
  };
}
