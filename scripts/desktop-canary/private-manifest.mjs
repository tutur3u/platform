// Run against a finished, independently approved release before transfer.
// Only the pin travels with the app. No source paths or host names are stored.
import { createHash, randomUUID } from 'node:crypto';
import { linkSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  ID,
  NAME,
  PRODUCT,
  pin,
} from '../../apps/desktop/app/src/main/private-update/policy.ts';
import {
  codeHash,
  directory,
  verify,
} from '../../apps/desktop/app/src/main/private-update/stage.ts';

async function publish(folder, arch) {
  if (!folder || !['arm64', 'x64'].includes(arch)) throw new Error();
  const incoming = resolve(folder);
  directory(incoming);
  const app = join(incoming, NAME);
  const info = await verify(app);
  if (info.CFBundleIdentifier !== ID || info.CFBundleExecutable !== PRODUCT)
    throw new Error();
  const expected = pin(
    {
      build: info.TuturuuuBuild,
      arch,
      cdHash: await codeHash(app, arch),
      sha256: createHash('sha256')
        .update(
          readFileSync(join(app, 'Contents/_CodeSignature/CodeResources'))
        )
        .digest('hex'),
    },
    arch
  );
  await verify(app, expected);
  const temp = join(incoming, '.' + randomUUID());
  writeFileSync(temp, JSON.stringify(expected), { flag: 'wx', mode: 0o600 });
  try {
    linkSync(temp, join(incoming, 'manifest.json'));
  } finally {
    unlinkSync(temp);
  }
}

try {
  await publish(process.argv[2], process.argv[3]);
} catch {
  console.error(
    'Could not publish the private Canary pin. Check the signed app, CPU, permissions and destination.'
  );
  process.exitCode = 1;
}
