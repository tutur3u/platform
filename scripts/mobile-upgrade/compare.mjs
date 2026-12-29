/**
 * Compares two recordings of an Android app's private data. A recording is
 * `{ files: { path: { sha256, size, mode } }, keys: { alias: hash } }`.
 */

/**
 * Written by the platform or by AndroidX on every app update, whichever app is
 * installed. They hold no user data. Changes here are reported, not failed.
 */
const PLATFORM_FILES = [
  // Android empties this folder whenever an app is updated.
  /^data\/code_cache\//u,
  // androidx.profileinstaller stamps the time of the last app update.
  /^data\/files\/profileInstalled$/u,
  /^data\/files\/profileinstaller_profileWrittenFor_lastUpdateTime\.dat$/u,
];

export const isPlatformFile = (path) =>
  PLATFORM_FILES.some((pattern) => pattern.test(path));

function changedFile(before, after) {
  if (!after) return 'missing';
  if (before.size !== after.size) {
    return `size ${before.size} became ${after.size}`;
  }
  return before.sha256 === after.sha256 ? null : 'content changed';
}

export function compareRecordings(before, after, isPlatform = isPlatformFile) {
  const problems = [];
  const platform = [];
  for (const [path, file] of Object.entries(before.files)) {
    const change = changedFile(file, after.files[path]);
    if (!change) continue;
    (isPlatform(path) ? platform : problems).push(`${path}: ${change}`);
  }
  for (const [alias, hash] of Object.entries(before.keys)) {
    if (!(alias in after.keys)) problems.push(`key ${alias}: missing`);
    else if (after.keys[alias] !== hash) problems.push(`key ${alias}: changed`);
  }
  const added = (left, right) =>
    Object.keys(right)
      .filter((name) => !(name in left))
      .sort();
  return {
    problems: problems.sort(),
    platform: platform.sort(),
    newFiles: added(before.files, after.files),
    newKeys: added(before.keys, after.keys),
  };
}

const count = (number, thing) => `${number} ${thing}${number === 1 ? '' : 's'}`;

/** Says exactly what stayed the same in a comparison without problems. */
export function describeUnchanged(
  before,
  { platform },
  names = {
    files: 'Flutter files',
    key: 'keystore key',
    platform: 'platform marker',
  }
) {
  const files = Object.keys(before.files).length;
  const keys = count(Object.keys(before.keys).length, names.key);
  if (platform.length === 0) {
    return `all ${files} ${names.files} and ${keys} are identical`;
  }
  return `${files - platform.length} of ${files} ${names.files} and ${keys} are identical; ${count(platform.length, names.platform)} changed: ${platform.join(', ')}`;
}

/** What must be in the first recording for the comparison to mean anything. */
export function missingEvidence(recording, required) {
  return [
    ...required.files.filter((path) => !(recording.files[path]?.size > 0)),
    ...required.keys
      .filter((alias) => !(alias in recording.keys))
      .map((alias) => `key ${alias}`),
  ];
}

/** Damages copies of a recording and requires every damage to be noticed. */
export function assertDamageIsNoticed(recording, path, alias) {
  const damage = {
    'one changed byte': (copy) => {
      const { sha256 } = copy.files[path];
      copy.files[path].sha256 =
        (sha256[0] === '0' ? '1' : '0') + sha256.slice(1);
    },
    'a missing file': (copy) => delete copy.files[path],
    'a missing key': (copy) => delete copy.keys[alias],
    'a replaced key': (copy) => {
      copy.keys[alias] = 'replaced';
    },
  };
  for (const [name, apply] of Object.entries(damage)) {
    const copy = structuredClone(recording);
    apply(copy);
    if (compareRecordings(recording, copy).problems.length !== 1) {
      throw new Error(`The comparison does not notice ${name}.`);
    }
  }
  if (compareRecordings(recording, recording).problems.length > 0) {
    throw new Error('The comparison reports differences between equal data.');
  }
}
