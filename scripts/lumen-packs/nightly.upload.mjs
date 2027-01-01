// Publishes one signed Tuturuuu (Nightly), and withdraws it again. README.md says
// how. Everything here belongs to Nightly alone: the bucket, the names and the
// addresses are written out, and no argument can change them.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { text } from 'node:stream/consumers';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parsePlist } from '../desktop-nightly/app-info.mjs';
import { isTime, point } from './desktop.upload.mjs';
import { LIMIT } from './downloads.upload.mjs';
import { isVersion } from './downloads.mjs';
import { withdrawNightly } from './nightly-publication.mjs';
import { PUBLICATION_KEY } from './publication-state.mjs';
import { describeNightly, IMAGE, NIGHTLY, ZIP } from './nightly.mjs';
import { bucket, read, sha256, storeFixed } from './upload.mjs';

export const NIGHTLY_BUCKET = 'tuturuuu-desktop-nightly';
export const APP = {
  name: 'Tuturuuu (Nightly)',
  id: 'com.tuturuuu.desktop.nightly',
};
const ADDRESS = `https://tuturuuu.com${NIGHTLY}`;
const FEED = 'releases.json';
const LATEST = 'latest.json';
const SUMS = 'SHA256SUMS';
/** What the signing run calls them, and what people download. */
const SIGNED = { [ZIP]: 'Nightly.zip', [IMAGE]: 'Nightly.dmg' };
const FILES = [IMAGE, LATEST, FEED, ZIP].sort();
const APPROVALS = new URL(
  '../desktop-nightly-release/approvals/',
  import.meta.url
);

/** The commit that was approved for this build. */
async function approvedCommit(build) {
  const path = new URL(`${build}.json`, APPROVALS);
  const approval = JSON.parse(await readFile(path, 'utf8'));
  assert.equal(approval.app, APP.id, 'The approval is for another app');
  assert.equal(approval.build, String(build), 'It is for another build');
  assert.match(approval.source_sha, /^[a-f0-9]{40}$/u);
  return approval.source_sha;
}

const SIGN = new URL('../desktop-nightly-release/sign.mjs', import.meta.url);

/**
 * Reads the zip and the disk image as the signing run did: our signature and
 * Apple's ticket on both, and the same app in both. It gets a copy of its own,
 * made from the bytes that are published. Needs macOS.
 */
async function checkSigned({ zip, image, build, commit }) {
  const temp = await mkdtemp(join(tmpdir(), 'nightly-check-'));
  try {
    await writeFile(join(temp, SIGNED[ZIP]), zip, { flag: 'wx' });
    await writeFile(join(temp, SIGNED[IMAGE]), image, { flag: 'wx' });
    execFileSync(process.execPath, [fileURLToPath(SIGN), 'verify'], {
      env: {
        PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
        TMPDIR: tmpdir(),
        RUNNER_TEMP: temp,
        NIGHTLY_BUILD: build,
        NIGHTLY_SOURCE_SHA: commit,
      },
      stdio: ['ignore', 'ignore', 'inherit'],
    });
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

/** What the app in the zip says about itself. Needs macOS. */
function infoInZip(path) {
  const unzip = (...args) =>
    execFileSync('/usr/bin/unzip', args, { maxBuffer: 16 * 1024 * 1024 });
  const names = unzip('-Z1', path).toString('utf8').split('\n').filter(Boolean);
  assert.ok(
    names.length > 0 &&
      names.every(
        (name) =>
          name.startsWith(`${APP.name}.app/`) &&
          !name.split('/').some((part) => part === '..' || /^\._/u.test(part))
      ),
    'The zip must hold the app and nothing else'
  );
  return parsePlist(unzip('-p', path, `${APP.name}.app/Contents/Info.plist`));
}

const about = (name, bytes) => ({
  name,
  size: bytes.length,
  sha256: sha256(bytes),
});

/** Both lists, from the files alone. So a changed list never fits its files. */
function listsOf({ info, commit, published, image, zip }) {
  for (const [key, value] of Object.entries({
    CFBundleIdentifier: APP.id,
    CFBundleName: APP.name,
    CFBundleExecutable: APP.name,
  }))
    assert.equal(info[key], value, `Unexpected ${key}`);
  const version = info.CFBundleShortVersionString;
  const build = Number(info.TuturuuuBuild);
  assert.ok(isVersion(version), 'This is no version');
  // The website lists nothing else, and it makes every Nightly a newer one.
  assert.match(info.TuturuuuBuild, /^\d{6}(?!00)\d{2}$/u, 'This is no build');
  assert.equal(version.split('.')[2], info.TuturuuuBuild, 'Another build');
  const macos = info.LSMinimumSystemVersion;
  assert.match(macos, /^[1-9]\d{0,2}(?:\.\d{1,3}){0,2}$/u);
  if (published !== undefined) assert.ok(isTime(published), 'This is no time');
  const files = { image: about(IMAGE, image), zip: about(ZIP, zip) };
  return {
    version,
    latest: {
      version,
      build,
      published,
      name: APP.name,
      app: APP.id,
      processor: 'arm64',
      macos,
      commit,
      files,
    },
    feed: {
      currentRelease: version,
      releases: [
        {
          version,
          updateTo: {
            version,
            pub_date: published,
            name: version,
            notes: '',
            url: `${ADDRESS}${version}/${ZIP}`,
            sha256: files.zip.sha256,
            size: files.zip.size,
          },
        },
      ],
    },
  };
}

async function readFiles(directory, names) {
  const files = new Map();
  for (const name of names) {
    const info = await lstat(join(directory, name));
    if (!info.isFile() || info.size === 0 || info.size > LIMIT)
      throw new Error(`${name} is not a file of up to 300 MB`);
    files.set(name, await readFile(join(directory, name)));
  }
  return files;
}

const sumsOf = (files) =>
  FILES.map((name) => `${sha256(files.get(name))}  ${name}\n`).join('');

/**
 * Makes the folder to publish from the two files of a signing run. `approved`
 * is the SHA-256 of the zip that the run printed. The run prints none for the
 * image, so the image has to pass the whole check here. Returns the SHA-256 of
 * the new SHA256SUMS, which a person approves after looking at the folder.
 */
export async function prepare(
  signed,
  approved,
  folder,
  { readInfo = infoInZip, commitOf = approvedCommit, check = checkSigned } = {}
) {
  const found = await readFiles(signed, Object.values(SIGNED));
  const [zip, image] = [found.get(SIGNED[ZIP]), found.get(SIGNED[IMAGE])];
  assert.equal(sha256(zip), approved, 'This is not the zip of that run');
  const info = readInfo(join(signed, SIGNED[ZIP]));
  const commit = await commitOf(info.TuturuuuBuild);
  const { latest, feed } = listsOf({
    info,
    commit,
    image,
    zip,
  });
  await check({ zip, image, build: info.TuturuuuBuild, commit });
  await mkdir(folder, { mode: 0o700 });
  for (const [name, bytes] of [
    [ZIP, zip],
    [IMAGE, image],
    [LATEST, JSON.stringify(latest)],
    [FEED, JSON.stringify(feed)],
  ])
    await writeFile(join(folder, name), bytes, { flag: 'wx' });
  const sums = sumsOf(await readFiles(folder, FILES));
  await writeFile(join(folder, SUMS), sums, { flag: 'wx' });
  return sha256(sums);
}

/** Reads the folder again, and refuses it unless every byte fits. */
export async function planNightly(
  directory,
  approved,
  { readInfo = infoInZip, commitOf = approvedCommit } = {}
) {
  assert.deepEqual(
    (await readdir(directory)).sort(),
    [...FILES, SUMS].sort(),
    'Unexpected set of files'
  );
  const files = await readFiles(directory, [...FILES, SUMS]);
  const sums = files.get(SUMS);
  assert.equal(sha256(sums), approved, 'SHA256SUMS is not the approved one');
  assert.equal(sumsOf(files), String(sums), 'Files differ from SHA256SUMS');
  const info = readInfo(join(directory, ZIP));
  const { version, latest, feed } = listsOf({
    info,
    commit: await commitOf(info.TuturuuuBuild),
    published: JSON.parse(String(files.get(LATEST))).published,
    image: files.get(IMAGE),
    zip: files.get(ZIP),
  });
  for (const [name, list] of [
    [LATEST, latest],
    [FEED, feed],
  ])
    assert.equal(
      String(files.get(name)),
      JSON.stringify(list),
      `${name} does not describe these files`
    );
  return {
    version,
    latest: files.get(LATEST),
    feed: files.get(FEED),
    items: [IMAGE, ZIP].map((name) => {
      const path = `${version}/${name}`;
      return { ...describeNightly(path), path, bytes: files.get(name) };
    }),
  };
}

const parsed = (bytes) => {
  try {
    return JSON.parse(String(bytes));
  } catch {
    return null;
  }
};
/** The version of a list, or null if it isn't one of Nightly's. */
export function latestVersion(bytes) {
  const list = parsed(bytes);
  return list?.app === APP.id && isVersion(list.version) ? list.version : null;
}
export function feedVersion(bytes) {
  const list = parsed(bytes);
  const version = list?.currentRelease;
  return isVersion(version) &&
    list.releases?.length === 1 &&
    list.releases[0].updateTo?.url === `${ADDRESS}${version}/${ZIP}`
    ? version
    : null;
}

const POINTERS = [
  { path: 'latest/releases.json', versionOf: feedVersion },
  { path: 'latest.json', versionOf: latestVersion },
].map((pointer) => ({ ...describeNightly(pointer.path), ...pointer }));

/** What is offered now. Another app's list there means another app's bucket. */
async function offered(call) {
  const live = [];
  for (const { key, path, versionOf } of POINTERS) {
    const file = await read(call, key);
    const version = file && versionOf(file.bytes);
    if (file && !version) throw new Error(`${path} is not one of Nightly's`);
    live.push(version);
  }
  return live;
}

function datedFeed(feed, published) {
  const value = JSON.parse(String(feed));
  value.releases[0].updateTo.pub_date = published;
  return Buffer.from(JSON.stringify(value));
}

async function matchingFeed(call, version, feed) {
  const live = await read(call, POINTERS[0].key);
  if (!live || feedVersion(live.bytes) !== version) return null;
  const published = parsed(live.bytes)?.releases?.[0]?.updateTo?.pub_date;
  if (!isTime(published) || !live.bytes.equals(datedFeed(feed, published)))
    throw new Error('The live Nightly feed differs for this version');
  return published;
}

async function requireLegacyPublication(call) {
  if (await read(call, PUBLICATION_KEY))
    throw new Error('Use the Nightly publication transaction');
}

/** Each step is allowed on its own, and refuses to run before the one above. */
export const STEPS = {
  /** Whoever knows the version can download it. */
  async files({ items }, call) {
    await offered(call);
    const done = [];
    for (const item of items) {
      const written = await storeFixed(call, item);
      done.push(`${written ? 'uploaded' : 'unchanged'} ${item.path}`);
    }
    return done;
  },
  /** Installed copies update to it. */
  async feed({ version, feed, items }, call, now = () => new Date()) {
    await requireLegacyPublication(call);
    await offered(call);
    for (const { key, path, bytes } of items)
      if (!(await read(call, key))?.bytes.equals(bytes))
        throw new Error(`${path} must be published first`);
    const published = await matchingFeed(call, version, feed);
    return point(call, {
      ...POINTERS[0],
      version,
      bytes: datedFeed(feed, published ?? now().toISOString()),
    });
  },
  /** The website and Stable's switch offer it. */
  async latest({ version, feed, latest }, call) {
    await requireLegacyPublication(call);
    await offered(call);
    const published = await matchingFeed(call, version, feed);
    if (!published)
      throw new Error('latest/releases.json must name this version first');
    const value = JSON.parse(String(latest));
    value.published = published;
    return point(call, {
      ...POINTERS[1],
      version,
      bytes: Buffer.from(JSON.stringify(value)),
    });
  },
  /**
   * Ends the offer of this version, updates first. A list that names another
   * version stays, so a build that only `feed` has offered can be withdrawn too.
   * The files stay, and so do installed copies.
   */
  async withdraw({ version }, call) {
    if (await read(call, PUBLICATION_KEY)) {
      await withdrawNightly(version, call);
      return [`withdrawn ${version}`];
    }
    const live = await offered(call);
    if (!live.includes(version) && live.some(Boolean))
      throw new Error('Another version is offered');
    const done = [];
    for (const [index, { key, path }] of POINTERS.entries()) {
      if (live[index] !== version) {
        done.push(`${live[index] ? 'unchanged' : 'absent'} ${path}`);
        continue;
      }
      const { status } = await call('DELETE', key);
      if (status !== 204 || (await read(call, key)))
        throw new Error(`${path} is still there`);
      done.push(`withdrawn ${path}`);
    }
    return done;
  },
};

const USAGE = `Usage: nightly.upload.mjs prepare <folder of the run> <SHA-256 of the zip> <new folder>
       nightly.upload.mjs plan <folder> <SHA-256 of SHA256SUMS>
       nightly.upload.mjs ${Object.keys(STEPS).join('|')} <folder> <SHA-256 of SHA256SUMS> < token.json`;

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const [step, directory, approved, folder, ...rest] = process.argv.slice(2);
  const isPrepare = step === 'prepare';
  if (
    !approved ||
    rest.length ||
    isPrepare !== Boolean(folder) ||
    !(isPrepare || step === 'plan' || Object.hasOwn(STEPS, step))
  )
    throw new Error(USAGE);
  if (isPrepare) console.log(await prepare(directory, approved, folder));
  else {
    const plan = await planNightly(directory, approved);
    if (step === 'plan') {
      for (const { path, bytes } of plan.items)
        console.log(`files: ${path} (${bytes.length} bytes)`);
      console.log(`feed: ${plan.feed}\nlatest: ${plan.latest}`);
    } else {
      const call = bucket({
        account: process.env.CLOUDFLARE_ACCOUNT_ID ?? '',
        name: NIGHTLY_BUCKET,
        token: JSON.parse(await text(process.stdin)),
      });
      for (const line of await STEPS[step](plan, call)) console.log(line);
    }
  }
}
