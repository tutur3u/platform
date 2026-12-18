#!/usr/bin/env node

// The Android app declares no microphone foreground service: Live and Meet
// use the microphone only while the app is in the foreground, and Google Play
// requires a declared background use for FOREGROUND_SERVICE_MICROPHONE.

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const MICROPHONE_PERMISSION =
  'android.permission.FOREGROUND_SERVICE_MICROPHONE';
const SERVICE_TYPE_ATTRIBUTE =
  /android:foregroundServiceType\s*=\s*"([^"]*)"/gu;

/** Lists the microphone foreground-service declarations in manifest XML. */
function findMicrophoneForegroundService(xml) {
  const problems = [];
  if (xml.includes(MICROPHONE_PERMISSION)) {
    problems.push(`declares ${MICROPHONE_PERMISSION}`);
  }
  for (const [, value] of xml.matchAll(SERVICE_TYPE_ATTRIBUTE)) {
    const types = value.split('|').map((type) => type.trim());
    if (types.includes('microphone')) {
      problems.push(`declares foregroundServiceType="${value}"`);
    }
  }
  return problems;
}

/** Finds merged manifests that Gradle wrote for one variant, e.g. productionRelease. */
function findMergedManifests(intermediatesDir, variant) {
  const found = [];
  if (!fs.existsSync(intermediatesDir)) return found;
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const entryPath = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(entryPath);
      else if (entry.name === 'AndroidManifest.xml') {
        const relative = path.relative(intermediatesDir, entryPath);
        const segments = relative.split(path.sep);
        if (
          segments.includes(variant) &&
          /manifest/iu.test(segments[0] ?? '')
        ) {
          found.push(entryPath);
        }
      }
    }
  };
  walk(intermediatesDir);
  return found.sort();
}

/** Throws when a merged manifest or the bundle declares a microphone foreground service. */
function assertNoMicrophoneForegroundService({
  intermediatesDir,
  variant,
  aabPath,
  readBundleManifest = readAabManifest,
}) {
  const manifests = findMergedManifests(intermediatesDir, variant);
  if (manifests.length === 0) {
    throw new Error(
      `No merged ${variant} AndroidManifest.xml under ${intermediatesDir}; the microphone foreground-service check cannot run.`
    );
  }
  const problems = manifests.flatMap((manifest) =>
    findMicrophoneForegroundService(fs.readFileSync(manifest, 'utf8')).map(
      (problem) => `${path.relative(intermediatesDir, manifest)} ${problem}`
    )
  );
  // The bundle stores its manifest as compiled protobuf, which still carries
  // permission names as plain strings.
  if (aabPath && readBundleManifest(aabPath).includes(MICROPHONE_PERMISSION)) {
    problems.push(
      `${path.basename(aabPath)} declares ${MICROPHONE_PERMISSION}`
    );
  }
  if (problems.length > 0) {
    throw new Error(
      `Android release declares a microphone foreground service:\n${problems.join('\n')}`
    );
  }
  return manifests;
}

function readAabManifest(aabPath) {
  const result = spawnSync(
    'unzip',
    ['-p', aabPath, 'base/manifest/AndroidManifest.xml'],
    { encoding: 'latin1', maxBuffer: 16 * 1024 * 1024 }
  );
  if (result.error || result.status !== 0 || !result.stdout) {
    throw new Error(
      `Could not read base/manifest/AndroidManifest.xml from ${aabPath}.`
    );
  }
  return result.stdout;
}

module.exports = {
  MICROPHONE_PERMISSION,
  assertNoMicrophoneForegroundService,
  findMergedManifests,
  findMicrophoneForegroundService,
};
