import { join } from 'node:path';
import { assertDesktopLease, runCommand } from './command.mjs';
import { readDraftRelease } from './draft-release.mjs';
import { DESKTOP_PLATFORMS } from './platforms.mjs';
import { recordedPackages } from './release-notes.mjs';

// A rerun of a failed platform leg, or a fresh release of the same commit,
// reuses the commit's ledger tag. When an earlier attempt already published a
// verified subset, only the missing platform assets are added. Published
// assets are never replaced. A rebuild can differ byte for byte (a signed
// package is re-timestamped), so the published asset stays authoritative and
// the notes keep the record of the run that tested it.
export function planTopUp(
  release,
  { tag, source, files, kept = keptPackages(release, tag) }
) {
  if (
    release?.tag_name !== tag ||
    release?.target_commitish !== source ||
    release?.draft !== false ||
    release?.prerelease !== true ||
    !Array.isArray(release?.assets)
  )
    throw new Error(
      `Desktop release ${tag} exists but is not this commit's published beta; inspect it before rerunning`
    );
  // The refreshed notes list every published package. One this run did not
  // build needs the record of the run that published it; otherwise its
  // checksum and warnings would vanish.
  const absent = release.assets.filter(
    (asset) =>
      asset?.state === 'uploaded' &&
      !files.some((file) => file.name === asset?.name) &&
      !kept.has(asset?.name)
  );
  if (absent.length)
    throw new Error(
      `Rerun is missing verified packages already on ${tag} (${absent.map((asset) => asset?.name).join(', ')}); rerun every platform job`
    );
  // Check both the existing release and its final readback. A re-signed Mac
  // build cannot prove that a different disk image launched; only the record
  // of the run that launched the published one can.
  const mac = files.find((file) => file.name === DESKTOP_PLATFORMS.macos.name);
  if (
    mac &&
    release.assets.some(
      (item) =>
        item?.name === mac.name &&
        item.state === 'uploaded' &&
        item.digest !== `sha256:${mac.sha256}` &&
        item.digest !== `sha256:${kept.get(mac.name)?.sha256}`
    )
  )
    throw new Error('Published Mac disk image differs from the smoke test');
  const missing = [];
  for (const file of files) {
    const asset = release.assets.find((item) => item?.name === file.name);
    // A failed upload can leave an empty `starter` asset; it is replaced.
    if (!asset || asset.state !== 'uploaded') missing.push(file);
  }
  return missing;
}

/** Published packages whose bytes match the record their own run left. */
export function keptPackages(release, tag) {
  const records = recordedPackages(release?.body, tag);
  for (const [name, { sha256 }] of records)
    if (
      !release.assets?.some(
        (asset) =>
          asset?.name === name &&
          asset.state === 'uploaded' &&
          asset.digest === `sha256:${sha256}`
      )
    )
      records.delete(name);
  return records;
}

/** The release's packages, described by whoever tested the published bytes. */
export function publishedPackages(release, files, kept) {
  return Object.values(DESKTOP_PLATFORMS).flatMap(({ name }) => {
    const asset = release.assets?.find(
      (item) => item?.name === name && item.state === 'uploaded'
    );
    if (!asset) return [];
    const sha256 = /^sha256:([a-f0-9]{64})$/u.exec(asset.digest ?? '')?.[1];
    if (!sha256 || !Number.isSafeInteger(asset.size))
      throw new Error(`Published asset ${name} has no verifiable digest`);
    const tested = [files.find((file) => file.name === name), kept.get(name)]
      .filter(Boolean)
      .find((item) => item.sha256 === sha256);
    return [
      {
        name,
        sha256,
        size: asset.size,
        // Nobody on record tested these bytes, so the notes make no claim.
        verification: tested?.verification ?? 'published-unverified',
      },
    ];
  });
}

export function topUpRelease(
  { tag, source, files, directory, writeNotes },
  execute = runCommand
) {
  const { release } = readDraftRelease(tag, execute);
  // Read once: later notes already describe packages of this attempt.
  const kept = keptPackages(release, tag);
  const plan = { tag, source, files, kept };
  const missing = planTopUp(release, plan);
  const gh = (args) => {
    assertDesktopLease(execute);
    execute('gh', args, { stdio: 'inherit' });
  };
  const editNotes = (packages) =>
    gh([
      'release',
      'edit',
      tag,
      '--repo',
      'tutur3u/platform',
      '--notes-file',
      writeNotes(packages),
    ]);
  const accepted = (current) => publishedPackages(current, files, kept);
  // The updater rejects a release with a half-uploaded asset, so starters for
  // the attempted names are removed before uploading and after a failure.
  const clearStarters = (current) => {
    for (const asset of current.assets ?? [])
      if (
        asset?.state !== 'uploaded' &&
        missing.some((file) => file.name === asset?.name)
      )
        gh([
          'api',
          '--method',
          'DELETE',
          `repos/tutur3u/platform/releases/assets/${asset.id}`,
        ]);
  };
  if (missing.length) {
    clearStarters(release);
    // Checksums and warnings go public before the packages they describe.
    editNotes([...accepted(release), ...missing]);
    const upload = [
      'release',
      'upload',
      tag,
      '--repo',
      'tutur3u/platform',
      ...missing.map(({ name }) => join(directory, name)),
    ];
    // A refused check is not a failed upload. Do not start recovery writes.
    assertDesktopLease(execute);
    try {
      execute('gh', upload, { stdio: 'inherit' });
    } catch (error) {
      // List exactly what GitHub accepted, and drop half-uploaded leftovers.
      const current = readDraftRelease(tag, execute).release;
      planTopUp(current, plan);
      clearStarters(current);
      editNotes(accepted(current));
      throw error;
    }
  } else {
    editNotes(accepted(release));
  }
  const { release: after } = readDraftRelease(tag, execute);
  const packages = accepted(after);
  if (
    planTopUp(after, plan).length ||
    missing.some(
      ({ name, sha256 }) =>
        !packages.some((item) => item.name === name && item.sha256 === sha256)
    )
  )
    throw new Error(`Desktop release ${tag} is still missing verified assets`);
  return { added: missing.map(({ name }) => name), packages };
}
