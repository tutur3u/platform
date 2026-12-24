import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { packMacosBundle } from '../desktop-deployment/macos-bundle.mjs';
import { digest } from './release-files.mjs';
import { MAC_PROGRAM, STANDALONE_FILES } from './standalone.mjs';

const run = promisify(execFile);

/** Runs the signing step without any credential, and returns why it stopped. */
async function stopped(t, { inside = MAC_PROGRAM, sums } = {}) {
  const temp = await mkdtemp(join(tmpdir(), 'lumen-sign-'));
  t.after(() => rm(temp, { recursive: true }));
  const standalone = join(temp, 'lumen-unsigned-standalone');
  await mkdir(standalone);
  let list = '';
  for (const name of STANDALONE_FILES) {
    const file = join(standalone, name);
    await writeFile(file, name === 'VERSION' ? '0.6.0\n' : name);
    list += `${await digest(file)}  ${name}\n`;
  }
  await writeFile(join(standalone, 'SHA256SUMS'), list);
  const app = join(temp, 'Lumen.app');
  const packaged = join(app, 'Contents/Resources/app');
  await mkdir(packaged, { recursive: true });
  await writeFile(join(packaged, 'package.json'), '{"version":"0.6.0"}');
  await writeFile(join(packaged, MAC_PROGRAM), inside);
  const { stderr } = await run(
    process.execPath,
    [join(import.meta.dirname, 'sign.mjs')],
    {
      env: {
        PATH: process.env.PATH,
        RUNNER_TEMP: temp,
        LUMEN_VERSION: '0.6.0',
        LUMEN_BUNDLE_SHA256: await packMacosBundle(
          app,
          join(temp, 'lumen-unsigned-macos')
        ),
        LUMEN_STANDALONE_SUMS:
          sums ?? (await digest(join(standalone, 'SHA256SUMS'))),
      },
    }
  ).then(
    () => assert.fail('It signed without credentials'),
    (error) => error
  );
  return /^Error: (.+)$/mu.exec(stderr)?.[1];
}

test('only the programs of the build job, and an app with the same one, are signed', async (t) => {
  // Everything fits, so only the credentials are missing.
  assert.match(await stopped(t), /requires Developer ID signing/u);
  for (const sums of ['0'.repeat(64), ''])
    assert.equal(
      await stopped(t, { sums }),
      'The programs differ from the build job'
    );
  assert.equal(
    await stopped(t, { inside: 'another program' }),
    'The app holds another program'
  );
});
