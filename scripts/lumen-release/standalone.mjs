import { appendFile, readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { digest } from './release-files.mjs';

export const MAC_PROGRAM = 'lumen-darwin-arm64';
export const STANDALONE_FILES = [
  MAC_PROGRAM,
  'lumen-linux-arm64',
  'lumen-linux-x64',
  'lumen-windows-x64.exe',
  'install.sh',
  'install.ps1',
  'VERSION',
];
const SHA256 = /^[0-9a-f]{64}$/u;

/**
 * Checks the programs that one build made: exactly these files, each as listed
 * in SHA256SUMS, and the Mac program equal to the one that was built and tested
 * separately from the same commit. Returns the version and the digest of the list.
 */
export async function checkStandalone(directory, tested) {
  if (!SHA256.test(tested ?? ''))
    throw new Error('Pass the SHA-256 of the tested Mac program');
  const found = (await readdir(directory)).sort();
  if (found.join() !== ['SHA256SUMS', ...STANDALONE_FILES].sort().join())
    throw new Error('Unexpected set of programs');
  const rows = [];
  for (const name of STANDALONE_FILES)
    rows.push([name, await digest(join(directory, name))]);
  const list = rows.map(([name, sum]) => `${sum}  ${name}\n`).join('');
  if (list !== (await readFile(join(directory, 'SHA256SUMS'), 'utf8')))
    throw new Error('The programs differ from SHA256SUMS');
  const built = rows.find(([name]) => name === MAC_PROGRAM)[1];
  if (built !== tested)
    throw new Error(
      `This build made ${built}, the tested program is ${tested}`
    );
  return {
    version: (await readFile(join(directory, 'VERSION'), 'utf8')).trim(),
    sums: await digest(join(directory, 'SHA256SUMS')),
  };
}

/** Before signing: also exactly what the build job of this run reported. */
export async function acceptStandalone(directory, tested, reported) {
  if (!SHA256.test(reported?.sums ?? '') || !reported.version)
    throw new Error('The build job did not report its programs');
  const { sums, version } = await checkStandalone(directory, tested);
  if (sums !== reported.sums || version !== reported.version)
    throw new Error('The programs differ from the build job');
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const [mode, directory] = process.argv.slice(2);
  const {
    GITHUB_OUTPUT,
    LUMEN_TESTED_SHA256: tested,
    LUMEN_STANDALONE_SUMS: sums,
    LUMEN_VERSION: version,
  } = process.env;
  if (mode === 'report' && directory && GITHUB_OUTPUT) {
    const made = await checkStandalone(directory, tested);
    await appendFile(
      GITHUB_OUTPUT,
      `sums=${made.sums}\nversion=${made.version}\n`
    );
  } else if (mode === 'accept' && directory)
    await acceptStandalone(directory, tested, { sums, version });
  else throw new Error('Usage: standalone.mjs report|accept <folder>');
}
