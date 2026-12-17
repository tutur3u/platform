import normalizer from '../ci/normalize-release-notes.js';
import { runCommand } from './command.mjs';
import { DESKTOP_PLATFORMS, PLATFORM_NAMES } from './platforms.mjs';
import { desktopReleaseTag } from './release-version.mjs';

const repository = 'tutur3u/platform';
const github = `https://github.com/${repository}`;
const maxEntries = 12;
// Matches the platform names on tuturuuu.com/download.
const CHECKSUM_COMMANDS = {
  windows: (name) => `Get-FileHash .\\${name} -Algorithm SHA256`,
  macos: (name) => `shasum -a 256 ${name}`,
  linux: (name) => `sha256sum ${name}`,
};

function platformOf(name) {
  const platform = Object.keys(DESKTOP_PLATFORMS).find(
    (key) => DESKTOP_PLATFORMS[key].name === name
  );
  if (!platform) throw new Error(`Unknown desktop package: ${name}`);
  return platform;
}

// Same unit and rounding as the download page.
export function formatSize(bytes) {
  return `${Math.ceil(bytes / 1024 / 1024)} MB`;
}

// Desktop ships from apps/mobile, so it uses the same commit filter and store
// normalizer as the mobile beta notes, split into Highlights and Fixes.
export function classifyChanges(subjects) {
  const features = [];
  const others = [];
  for (const subject of subjects) {
    (/^feat(?:\([^)]*\))?!?:/iu.test(subject.trim()) ? features : others).push(
      subject
    );
  }
  const normalize = (lines) =>
    normalizer
      .normalizeMobileReleaseNotes(lines.join('\n'))
      .split('\n')
      .filter(Boolean)
      .map((line) => line.slice(2));
  return { highlights: normalize(features), fixes: normalize(others) };
}

// Production syncs can rewrite history, so the previous source is not always an
// ancestor. A right-only cherry-pick range skips patch-equivalent commits that
// the previous beta already shipped.
export function changesSince(previous, source, git = runCommand) {
  if (
    ![previous, source].every(
      (value) =>
        typeof value === 'string' &&
        value.length === 40 &&
        /^[a-f0-9]{40}$/iu.test(value)
    )
  )
    return null;
  try {
    return classifyChanges(
      git(
        'git',
        [
          'log',
          '--no-merges',
          '--right-only',
          '--cherry-pick',
          '--format=%s',
          '--end-of-options',
          `${previous}...${source}`,
          '--',
          'apps/mobile',
        ],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }
      ).split('\n')
    );
  } catch {
    return null;
  }
}

function bullets(entries, empty, more) {
  if (!entries.length) return `- ${empty}`;
  const shown = entries.slice(0, maxEntries).map((entry) => `- ${entry}`);
  if (entries.length > maxEntries)
    shown.push(`- …and ${entries.length - maxEntries} more in ${more}.`);
  return shown.join('\n');
}

function knownIssues(files, previous, missing) {
  const issues = [
    'This is an early-access beta, so some features may not be production-ready yet.',
  ];
  if (missing.length)
    issues.push(
      `Not included in this release: ${missing.map((platform) => PLATFORM_NAMES[platform]).join(', ')}. Its build or installed test did not pass, so its latest earlier release stays available.`
    );
  if (files.some(({ verification }) => verification === 'unsigned-windows'))
    issues.push(
      'Windows packages are UNSIGNED for now. SmartScreen may show "Windows protected your PC" or "Unknown publisher". After verifying the SHA-256 checksum below, choose More info, then Run anyway if you trust this release and Windows offers that option. Organization policy or Smart App Control may block unsigned apps; use the web app instead of disabling security protections. Unsigned beta updates require manually installing a verified package; the in-app updater requires publisher signatures.'
    );
  if (files.some(({ verification }) => verification === 'published-unverified'))
    issues.push(
      'Some packages were published by an earlier build of this release and were not re-verified by this one. Verify their SHA-256 checksums below, and check the code signature before running them.'
    );
  if (previous?.legacy)
    issues.push(
      `Desktop betas published before this one can't see it in the in-app updater. Download it once from [tuturuuu.com/download](https://tuturuuu.com/download); later updates arrive in the app as usual.`
    );
  return issues;
}

// Only packages this run verified get the provenance claim; kept packages
// published by an earlier build were not re-checked here.
function provenanceClaim(files) {
  const unverified = files.filter(
    ({ verification }) => verification === 'published-unverified'
  );
  if (!unverified.length)
    return 'All packages have cryptographically signed GitHub build provenance verified against this workflow, main ref, and exact source SHA before publication.';
  if (unverified.length === files.length)
    return 'These packages were published by an earlier build, and their GitHub build provenance was not re-verified; check it before installing.';
  return `Packages built by this run have cryptographically signed GitHub build provenance verified against this workflow, main ref, and exact source SHA before publication. ${unverified.map(({ name }) => name).join(', ')} came from an earlier build and were not re-verified; check their provenance before installing.`;
}

function trust({ name, verification }) {
  if (verification === 'published-unverified')
    return `${name}: published by an earlier build of this release; its signature was not re-verified (see Known issues).`;
  if (name.endsWith('.exe'))
    return verification === 'unsigned-windows'
      ? 'Windows: the installer is not code-signed yet (see Known issues).'
      : 'Windows packages have timestamped Authenticode signatures.';
  if (name.endsWith('.dmg'))
    return 'macOS packages are Developer ID signed, notarized, and stapled.';
  return 'Linux packages are unsigned Debian archives with CI installation and launch checks. Provenance signing authenticates the package bytes and build identity; it is separate from an embedded Debian publisher signature.';
}

const PACKAGES_MARKER =
  /^<!-- tuturuuu-desktop-packages (\{"tag":"[^"\\]+","packages":\[.*\]\}) -->$/u;
const VERIFICATIONS = {
  windows: ['unsigned-windows', 'authenticode-timestamped'],
  macos: ['developer-id-notarized-stapled'],
  linux: ['deb-package-verified'],
};

/**
 * What the runs behind a release recorded about the packages they tested, so
 * a later attempt can describe a package it did not build. Unreadable or
 * foreign records count as no record.
 */
export function recordedPackages(body, tag) {
  const records = new Map();
  const lines = (typeof body === 'string' ? body : '')
    .split(/\r?\n/u)
    .filter((line) => line.includes('tuturuuu-desktop-packages'));
  if (lines.length !== 1) return records;
  let record;
  try {
    record = JSON.parse(PACKAGES_MARKER.exec(lines[0])?.[1] ?? 'null');
  } catch {
    return records;
  }
  // A repeated key can replace the list that the pattern matched.
  if (record?.tag !== tag || !Array.isArray(record.packages)) return records;
  for (const item of record.packages) {
    const platform = Object.keys(DESKTOP_PLATFORMS).find(
      (key) => DESKTOP_PLATFORMS[key].name === item?.name
    );
    if (
      platform &&
      /^[a-f0-9]{64}$/u.test(item.sha256 ?? '') &&
      VERIFICATIONS[platform].includes(item.verification)
    )
      records.set(item.name, {
        name: item.name,
        sha256: item.sha256,
        verification: item.verification,
      });
  }
  return records;
}

/**
 * files: [{ name, sha256, size, verification }]
 * changes: { highlights, fixes } or null when history is unavailable.
 * requested: the platforms the run was asked for; absent ones are named.
 * previous: { tag, source, legacy } of the last published desktop beta.
 * macosInstalledSha256: the disk image SHA-256 that an installed smoke test
 * launched, in this run or the one that published it. The download page offers
 * a macOS package only when this marker names its exact bytes.
 */
export function renderDesktopReleaseNotes({
  version,
  build,
  source,
  run,
  files,
  requested = [],
  changes,
  previous,
  macosInstalledSha256,
}) {
  if (!/^[a-f0-9]{40}$/u.test(source ?? '') || !/^\d+$/u.test(run ?? ''))
    throw new Error('Invalid release identity');
  const tag = desktopReleaseTag(version, build);
  const ordered = Object.keys(DESKTOP_PLATFORMS)
    .map((platform) => files.find((file) => platformOf(file.name) === platform))
    .filter(Boolean);
  if (ordered.length !== files.length || !ordered.length)
    throw new Error('Release notes need one package per platform');
  const missing = requested.filter(
    (platform) => !files.some(({ name }) => platformOf(name) === platform)
  );
  const platforms = ordered.map(({ name }) => PLATFORM_NAMES[platformOf(name)]);
  const list =
    platforms.length > 1
      ? `${platforms.slice(0, -1).join(', ')}${platforms.length > 2 ? ',' : ''} and ${platforms.at(-1)}`
      : platforms[0];
  const compare = previous
    ? `${github}/compare/${previous.source}...${source}`
    : `${github}/commits/${source}`;
  const more = `the [full comparison](${compare})`;
  const unavailable =
    'Changes since the previous desktop beta are listed in the build details below.';
  const metadata = JSON.stringify({ version, tag, source, run });
  const recorded = ordered
    .filter(({ verification }) => verification !== 'published-unverified')
    .map(({ name, sha256, verification }) => ({ name, sha256, verification }));
  const packages = `<!-- tuturuuu-desktop-packages ${JSON.stringify({ tag, packages: recorded })} -->`;
  const mac = ordered.find(({ name }) => platformOf(name) === 'macos');
  // Only bytes that were verified and launched after installation get the
  // marker; a package without that record never does.
  const installed =
    mac &&
    /^[a-f0-9]{64}$/u.test(macosInstalledSha256 ?? '') &&
    mac.sha256 === macosInstalledSha256 &&
    mac.verification !== 'published-unverified'
      ? `\n<!-- tuturuuu-desktop-macos-installed ${JSON.stringify({ tag, sha256: mac.sha256 })} -->`
      : '';

  return `Tuturuuu ${version} is an early-access desktop beta for ${list}. Thanks for trying it! You can always get the latest build from [tuturuuu.com/download](https://tuturuuu.com/download).

## Highlights

${changes ? bullets(changes.highlights, 'No new features in this build.', more) : `- ${unavailable}`}

## Fixes

${changes ? bullets(changes.fixes, 'No fixes in this build.', more) : `- ${unavailable}`}

## Known issues

${knownIssues(ordered, previous, missing)
  .map((issue) => `- ${issue}`)
  .join('\n')}

## Downloads

| Platform | File | Size | SHA-256 |
| --- | --- | --- | --- |
${ordered
  .map(
    ({ name, size, sha256 }) =>
      `| ${PLATFORM_NAMES[platformOf(name)]} | [${name}](${github}/releases/download/${tag}/${name}) | ${formatSize(size)} | \`${sha256}\` |`
  )
  .join('\n')}

## Verify your download

Compare the SHA-256 in the table with the file you downloaded:

${ordered
  .map(
    ({ name }) =>
      `- ${PLATFORM_NAMES[platformOf(name)]}: \`${CHECKSUM_COMMANDS[platformOf(name)](name)}\``
  )
  .join('\n')}

${ordered.map(trust).join(' ')} ${provenanceClaim(ordered)} To check it with GitHub CLI:

\`\`\`sh
gh attestation verify <downloaded-package> --repo ${repository} --signer-workflow ${repository}/.github/workflows/desktop-beta.yaml --source-ref refs/heads/main --source-digest ${source} --deny-self-hosted-runners
\`\`\`

<details>
<summary>Build details</summary>

| Detail | Value |
| --- | --- |
| Version | \`${version}\` |
| Source commit | [\`${source.slice(0, 10)}\`](${github}/commit/${source}) |
| Workflow run | [${run}](${github}/actions/runs/${run}) |
| Previous desktop beta | ${previous ? `[\`${previous.tag}\`](${github}/releases/tag/${previous.tag}) ([changes](${compare}))` : 'None'} |

</details>

${packages}
<!-- tuturuuu-desktop-release ${metadata} -->${installed}
`;
}
