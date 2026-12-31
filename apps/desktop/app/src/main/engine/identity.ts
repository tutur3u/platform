import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { open, lstat } from 'node:fs/promises';
import { dirname, join } from 'node:path';

type Read = (file: string, args: string[]) => Promise<string>;

// Called only after checking the enclosing app signature. Its sealed plist
// records the executable after nested signing, before the app itself is signed.
export async function signedIdentity(
  program: string,
  read: Read
): Promise<string> {
  const folder = dirname(program);
  if (!(await lstat(folder)).isDirectory())
    throw new Error('Invalid engine directory');
  const info = join(folder, '../../Info.plist');
  const expected = (
    await read('/usr/bin/plutil', [
      '-extract',
      'TuturuuuEngineSHA256',
      'raw',
      '-o',
      '-',
      info,
    ])
  ).trim();
  if (!/^[a-f0-9]{64}$/u.test(expected))
    throw new Error('Missing engine identity');
  const handle = await open(
    program,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
  );
  try {
    const stat = await handle.stat();
    if (
      !stat.isFile() ||
      stat.nlink !== 1 ||
      stat.size < 1 ||
      stat.size > 512 * 1024 * 1024
    )
      throw new Error('Invalid engine program');
    const hash = createHash('sha256');
    for await (const chunk of handle.createReadStream({
      autoClose: false,
      end: stat.size - 1,
    }))
      hash.update(chunk);
    const current = await lstat(program);
    if (
      current.dev !== stat.dev ||
      current.ino !== stat.ino ||
      current.ctimeMs !== stat.ctimeMs ||
      hash.digest('hex') !== expected
    )
      throw new Error('Unexpected signed engine');
    return expected;
  } finally {
    await handle.close();
  }
}
