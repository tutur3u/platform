import { appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { verifyPublication } from './verify-publication.mjs';

const UNSIGNED = {
  windows: 'unsigned-windows',
  linux: 'deb-package-verified',
};

/**
 * Reports the digest of a package that may become a public artifact. A signed
 * package is refused: it would be downloadable before anyone approved it.
 */
export async function unsignedPackage(directory, source, run, platform) {
  if (!Object.hasOwn(UNSIGNED, platform))
    throw new Error('Only unsigned packages may become artifacts');
  const [file] = await verifyPublication(directory, source, run, platform);
  if (file.verification !== UNSIGNED[platform])
    throw new Error('A signed package must never become a public artifact');
  return file.sha256;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const { env } = process;
  const sha256 = await unsignedPackage(
    join(env.RUNNER_TEMP, 'desktop-artifacts'),
    env.GITHUB_SHA,
    env.GITHUB_RUN_ID,
    env.DESKTOP_PLATFORM
  );
  await appendFile(env.GITHUB_OUTPUT, `sha256=${sha256}\n`);
}
