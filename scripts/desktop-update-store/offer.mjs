// Makes the signed offer for a finished app. The private key comes through
// standard input only: never as an argument, in the environment or on the store.
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  sign,
} from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  readOffer,
  signedText,
} from '../../apps/desktop/app/src/main/update-core/offer.ts';

const execute = promisify(execFile);

/** Signs, and then reads the offer as the app of this channel will. */
export function signOffer(record, privateKey, rule, now = Date.now()) {
  const key = createPrivateKey(privateKey);
  const own = createPublicKey(key).export({ type: 'spki', format: 'der' });
  const theirs = createPublicKey(rule.offerKey);
  // An offer that no app accepts must not replace a good one.
  if (!own.equals(theirs.export({ type: 'spki', format: 'der' })))
    throw new Error('This is not the key that the app trusts');
  const bytes = Buffer.from(JSON.stringify(record));
  const file = Buffer.concat([sign(null, signedText(bytes), key), bytes]);
  readOffer(file, rule, now);
  return file;
}

/** What the finished app says about itself. Only on a Mac. */
export async function factsOf(app, arch) {
  const env = { LC_ALL: 'C', PATH: '/usr/bin:/bin' };
  await execute('/usr/bin/codesign', ['--verify', '--deep', '--strict', app], {
    env,
  });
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
