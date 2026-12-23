import { appendFile, lstat, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseReceipt } from './receipt.mjs';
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

/** Reads what one build made: exactly these files, each as listed in SHA256SUMS. */
export async function readStandalone(directory) {
  const names = ['SHA256SUMS', ...STANDALONE_FILES];
  const found = (await readdir(directory)).sort();
  if (found.join() !== names.sort().join())
    throw new Error('Unexpected set of programs');
  for (const name of names)
    if (!(await lstat(join(directory, name))).isFile())
      throw new Error(`${name} is not a regular file`);
  let list = '';
  for (const name of STANDALONE_FILES)
    list += `${await digest(join(directory, name))}  ${name}\n`;
  if (list !== (await readFile(join(directory, 'SHA256SUMS'), 'utf8')))
    throw new Error('The programs differ from SHA256SUMS');
  return {
    list,
    sums: await digest(join(directory, 'SHA256SUMS')),
    version: (await readFile(join(directory, 'VERSION'), 'utf8')).trim(),
  };
}

/** Every program and installer equals the ones built and tested on our own Mac. */
export async function checkStandalone(directory, receipt) {
  const own = parseReceipt(receipt);
  const { list, sums, version } = await readStandalone(directory);
  if (sums !== own.sums || version !== own.version)
    throw new Error(
      `The programs differ from the receipt. This build:\n${list}`
    );
  return { sums, version };
}

export async function reportStandalone(directory, receipt, output) {
  const { sums, version } = await checkStandalone(directory, receipt);
  await appendFile(output, `sums=${sums}\nversion=${version}\n`);
}

/** Before signing: also exactly what the build job of this run reported. */
export async function acceptStandalone(directory, receipt, reported) {
  const { sums, version } = await checkStandalone(directory, receipt);
  if (sums !== reported?.sums || version !== reported.version)
    throw new Error('The programs differ from the build job');
}
