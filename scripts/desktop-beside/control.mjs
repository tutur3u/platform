// The one change that no app made. Only the sum of the file can tell it, which
// is the hardest case for the comparison.
import { lstatSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { could } from './checks.mjs';
import { linesOf } from './places.mjs';

/** The first file below `folder` that is not empty, from the lines of a look. */
export function fileToChange(lines, folder) {
  const path = [...lines.keys()].find(
    (one) =>
      one.startsWith(`${folder}/`) && /^file \d+ [1-9]/u.test(lines.get(one))
  );
  could(path, 'There is no file to change');
  return path;
}

/**
 * A time that can be set again exactly. A disk keeps nanoseconds, and Node sets
 * times as seconds with a fraction, which rounds most milliseconds too. So this
 * is a whole second. The first look has to come after this.
 */
export function giveWholeTime(full) {
  const seconds = Math.floor(lstatSync(full).mtimeMs / 1000);
  utimesSync(full, seconds, seconds);
}

/** True when rights, size and time are equal and the sum is another one. */
export function onlySumDiffers(before, after) {
  const [old, now] = [before, after].map((line) => line?.split(' ') ?? []);
  return (
    old.length === 5 &&
    now.length === 5 &&
    old[0] === 'file' &&
    old.slice(0, 4).every((part, at) => part === now[at]) &&
    old[4] !== now[4]
  );
}

/** Another byte in one file, of the same length and with the same time. */
export function changeOneByte(base, path) {
  const full = join(base, path);
  const line = () => linesOf(base, path).get(path);
  const before = line();
  const { atimeMs, mtimeMs } = lstatSync(full);
  const bytes = readFileSync(full);
  bytes[0] ^= 1;
  writeFileSync(full, bytes);
  utimesSync(full, atimeMs / 1000, mtimeMs / 1000);
  could(onlySumDiffers(before, line()), 'More than the sum is another one');
}
