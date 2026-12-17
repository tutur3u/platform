// Writes what a publication approval covers to the run page, before the
// approver is asked: the commit, the exact tested files and what is missing.
import { appendFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import {
  DESKTOP_PLATFORMS,
  PLATFORM_NAMES,
  parsePlatforms,
} from './platforms.mjs';
import { testedDigests } from './select-publication.mjs';

const DIGEST = /^[a-f0-9]{64}$/u;
const SIGNING = {
  windows: '**NOT signed.** Windows warns before it starts.',
  macos: 'Signed and notarized',
  linux: 'Not signed by a publisher',
};

export function approvalSummary({
  source,
  version,
  build,
  evidence,
  actor,
  requested,
  tested,
}) {
  if (
    !/^[a-f0-9]{40}$/u.test(source ?? '') ||
    !/^\d+\.\d+\.\d+$/u.test(version ?? '') ||
    !/^[1-9]\d*$/u.test(build ?? '') ||
    !DIGEST.test(evidence ?? '') ||
    !/^[A-Za-z0-9-]+(?:\[bot\])?$/u.test(actor ?? '') ||
    !requested
  )
    throw new Error('Incomplete release identity');
  const platforms = parsePlatforms(requested);
  for (const platform of Object.keys(DESKTOP_PLATFORMS)) {
    const digest = tested[platform];
    if (digest && (!DIGEST.test(digest) || !platforms.includes(platform)))
      throw new Error(`Unexpected tested digest for ${platform}`);
  }
  const ready = platforms.filter((platform) => tested[platform]);
  if (!ready.length) throw new Error('No tested desktop package');
  const missing = platforms.filter((platform) => !tested[platform]);
  return `## Files this approval can publish

Tuturuuu ${version}, build ${build}, from commit \`${source}\`, started by ${actor}.
Required checks at that commit passed (record \`${evidence}\`).

| Platform | File | Tested SHA-256 | Publisher signature |
| --- | --- | --- | --- |
${ready
  .map(
    (platform) =>
      `| ${PLATFORM_NAMES[platform]} | ${DESKTOP_PLATFORMS[platform].name} | \`${tested[platform]}\` | ${SIGNING[platform]} |`
  )
  .join('\n')}

${
  missing.length
    ? `**Left out: ${missing.map((platform) => PLATFORM_NAMES[platform]).join(', ')}.** Its build, signing or installed test did not pass.`
    : 'No platform is left out.'
}

On a rerun, files that are already public for this build stay as they are. Only missing ones are added.
`;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const { env } = process;
  await appendFile(
    env.GITHUB_STEP_SUMMARY,
    approvalSummary({
      source: env.GITHUB_SHA,
      version: env.DESKTOP_VERSION,
      build: env.DESKTOP_BUILD,
      evidence: env.BETA_EVIDENCE,
      actor: env.STARTED_BY,
      requested: env.DESKTOP_BETA_PLATFORMS,
      tested: testedDigests(env),
    })
  );
}
