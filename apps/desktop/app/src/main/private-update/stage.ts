import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { directory, read } from '../update-core/journal.ts';
import {
  build,
  compatible,
  ID,
  type Info,
  NAME,
  OFF,
  type Pin,
  pin,
  requirement,
  switches,
} from './policy.ts';

export { directory, read };

const execute = promisify(execFile);
export const run = async (file: string, args: string[]) =>
  (
    await execute(file, args, {
      env: { LC_ALL: 'C' },
      timeout: 120_000,
      maxBuffer: 1024 * 1024,
    })
  ).stdout;

export function preferences(root: string) {
  try {
    directory(root);
    return switches(read(join(root, 'switches.json')));
  } catch {
    return OFF;
  }
}

export async function info(path: string): Promise<Info> {
  return JSON.parse(
    await run('/usr/bin/plutil', [
      '-convert',
      'json',
      '-o',
      '-',
      join(path, 'Contents/Info.plist'),
    ])
  );
}

export async function verify(path: string, expected?: Pin) {
  directory(path, false);
  const sign = (rule: string, target: string) =>
    run('/usr/bin/codesign', [
      '--verify',
      '--strict',
      '--deep',
      '-R',
      rule,
      target,
    ]);
  await sign(requirement(ID, expected?.cdHash), path);
  await sign(
    requirement(ID + '.engine'),
    join(path, 'Contents/Resources/lumen/lumen')
  );
  const assessment = await execute(
    '/usr/sbin/spctl',
    ['--assess', '--type', 'execute', '--verbose=4', path],
    {
      env: { LC_ALL: 'C' },
      timeout: 60_000,
    }
  );
  if (!/^source=Notarized Developer ID$/m.test(assessment.stderr))
    throw new Error('Untrusted app');
  if (expected) {
    if ((await codeHash(path, expected.arch)) !== expected.cdHash)
      throw new Error('Wrong architecture');
    const resources = join(path, 'Contents/_CodeSignature/CodeResources');
    const sha = createHash('sha256')
      .update(readFileSync(resources))
      .digest('hex');
    if (sha !== expected.sha256) throw new Error('Checksum mismatch');
  }
  return info(path);
}

export function offer(root: string, current: Info) {
  const folder = join(root, 'incoming');
  directory(folder);
  const candidate = pin(read(join(folder, 'manifest.json')), process.arch);
  if (Number(candidate.build) <= Number(build(current.TuturuuuBuild))) return;
  return candidate;
}

export const slot = (root: string, expected: Pin) =>
  join(root, 'stage-' + expected.cdHash);

export async function stage(
  root: string,
  current: Info,
  expected: Pin,
  download: string
) {
  directory(download);
  const source = join(download, NAME);
  compatible(current, await verify(source, expected), expected);
  const temp = await mkdtemp(join(root, '.copy-'));
  try {
    const copy = join(temp, NAME);
    await run('/usr/bin/ditto', [source, copy]);
    compatible(current, await verify(copy, expected), expected);
    await writeFile(join(temp, 'manifest.json'), JSON.stringify(expected), {
      mode: 0o600,
      flag: 'wx',
    });
    await rename(temp, slot(root, expected));
  } catch (error) {
    await rm(temp, { recursive: true, force: true });
    throw error;
  }
}

export async function codeHash(path: string, arch: string) {
  const { stderr } = await execute(
    '/usr/bin/codesign',
    [
      '--display',
      '--verbose=4',
      '--architecture',
      arch === 'x64' ? 'x86_64' : arch,
      path,
    ],
    { env: { LC_ALL: 'C' }, timeout: 10_000 }
  );
  const hash = /^CDHash=([0-9a-f]{40})$/m.exec(stderr)?.[1];
  if (!hash) throw new Error('Missing native signature');
  return hash;
}
