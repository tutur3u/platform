import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  assertFamilyId,
  assertSha,
  familyDirsUnder,
  verifySealedFamily,
} from './web-vinext-sealed-artifact.mjs';

// These reports depend on the build host and are verified by the seal checker.
// The output, asset manifest and import closure remain part of parity.
const hostReports = new Set(['check.json', 'dry-run.log']);

export function compareSealedRoots(manualRoot, ciRoot, sha, families) {
  assertSha(sha);
  const expected = [...new Set(families.map(assertFamilyId))].sort();
  if (!expected.length || expected.length !== families.length)
    throw new Error('Specify a nonempty list of distinct family IDs');

  const manual = familyDirsUnder(manualRoot);
  const ci = familyDirsUnder(ciRoot);
  for (const [label, dirs] of [
    ['manual', manual],
    ['CI', ci],
  ]) {
    if (Object.keys(dirs).sort().join(',') !== expected.join(','))
      throw new Error(
        `${label} sealed family set differs from requested scope`
      );
  }

  const comparisons = expected.map((family) => {
    const baseline = verifySealedFamily(manual[family], sha, {
      expectedFamily: family,
    });
    const candidate = verifySealedFamily(ci[family], sha, {
      expectedFamily: family,
    });
    const prior = baseline.seal.files;
    const next = candidate.seal.files;
    const paths = [...new Set([...Object.keys(prior), ...Object.keys(next)])]
      .filter((path) => !hostReports.has(path))
      .sort();
    const differences = paths.flatMap((path) => {
      const before = prior[path];
      const after = next[path];
      if (before?.sha256 === after?.sha256 && before?.bytes === after?.bytes)
        return [];
      return [
        { path, kind: !before ? 'added' : !after ? 'removed' : 'changed' },
      ];
    });
    return {
      family,
      manualSeal: baseline.sealSha256,
      ciSeal: candidate.sealSha256,
      comparedFiles: paths.length,
      differences,
    };
  });
  return {
    sha,
    matches: comparisons.every(({ differences }) => differences.length === 0),
    families: comparisons,
  };
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    const [sha, manualRoot, ciRoot, ...families] = process.argv.slice(2);
    if (!ciRoot || !families.length)
      throw new Error(
        'usage: web-vinext-seal-parity.mjs <sha> <manual-root> <ci-root> <family>...'
      );
    const result = compareSealedRoots(manualRoot, ciRoot, sha, families);
    console.log(JSON.stringify(result, null, 2));
    process.exitCode = result.matches ? 0 : 1;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
  }
}
