// Makes the signed offer for a finished app. The key itself never comes here:
// signer.swift keeps it, and gives back only a signature.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readOffer } from '../../apps/desktop/app/src/main/update-core/offer.ts';

const execute = promisify(execFile);

/**
 * `sign` gets the record and gives back the signature. The offer is then read as
 * the app of this channel will, so one that no app accepts never gets out.
 */
export async function makeOffer(record, sign, rule, now = Date.now()) {
  const bytes = Buffer.from(JSON.stringify(record));
  const file = Buffer.concat([await sign(bytes), bytes]);
  readOffer(file, rule, now);
  return file;
}

/** Asks our own program. It looks at the app itself before it signs. */
export function signWith(signer, app) {
  return (record) =>
    new Promise((resolve, reject) => {
      const child = execFile(
        signer,
        ['sign', app],
        { encoding: 'buffer', env: {}, timeout: 120_000, maxBuffer: 4096 },
        (error, out) => (error ? reject(error) : resolve(out))
      );
      child.stdin.on('error', () => {});
      child.stdin.end(record);
    });
}

/** What the finished app says about itself. Only on a Mac. */
export async function factsOf(app, { arch, requirement }) {
  const env = { LC_ALL: 'C', PATH: '/usr/bin:/bin' };
  // An app that the receiver refuses never gets an offer.
  await execute(
    '/usr/bin/codesign',
    ['--verify', '--deep', '--strict', '-R', `=${requirement}`, app],
    { env }
  );
  const { stderr } = await execute(
    '/usr/bin/codesign',
    [
      ...['--display', '--verbose=4', '--architecture'],
      ...[arch === 'x64' ? 'x86_64' : arch, app],
    ],
    { env }
  );
  const cdHash = /^CDHash=([0-9a-f]{40})$/m.exec(stderr)?.[1];
  if (!cdHash) throw new Error('This app is not signed');
  const { stdout } = await execute(
    '/usr/bin/plutil',
    ['-convert', 'json', '-o', '-', join(app, 'Contents/Info.plist')],
    { env }
  );
  const info = JSON.parse(stdout);
  const seal = createHash('sha256')
    .update(await readFile(join(app, 'Contents/_CodeSignature/CodeResources')))
    .digest('hex');
  return {
    app: info.CFBundleIdentifier,
    build: info.TuturuuuBuild,
    cdHash,
    seal,
  };
}
