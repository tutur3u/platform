import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import {
  appendFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  BUILT_FILES,
  checkOwner,
  checkSigned,
  collect,
  programsDigest,
  SIGNED_FILES,
} from './own-mac.mjs';
import { checkRun, JOBS, publish, UNSIGNED } from './publish.mjs';
import {
  digest,
  RELEASE_FILES,
  readRelease,
  writeChecksums,
} from './release-files.mjs';
import { STANDALONE_FILES } from './standalone.mjs';

const commit = 'a'.repeat(40);
const other = 'b'.repeat(40);
const VERSION = '0.7.0';
const RUN = '51';

/** One build's programs, the signed files, and the release made of both. */
async function release(t) {
  const root = await mkdtemp(join(tmpdir(), 'lumen-own-mac-'));
  t.after(() => rm(root, { recursive: true }));
  const [signed, programs] = ['signed', 'programs'].map((name) =>
    join(root, name)
  );
  await mkdir(signed);
  await mkdir(programs);
  for (const name of SIGNED_FILES)
    await writeFile(join(signed, name), `signed ${name}`);
  await writeFile(join(signed, 'SHA256SUMS'), 'of the signed files');
  let list = '';
  for (const name of STANDALONE_FILES) {
    const file = join(programs, name);
    await writeFile(file, name === 'VERSION' ? `${VERSION}\n` : name);
    list += `${await digest(file)}  ${name}\n`;
  }
  await writeFile(join(programs, 'SHA256SUMS'), list);
  const output = join(root, 'release');
  await collect(signed, programs, output);
  return { root, signed, programs, output, list };
}

const line = async (directory, { sha = commit, version = VERSION } = {}) => {
  const [image, update, program] = await Promise.all(
    SIGNED_FILES.map((name) => digest(join(directory, name)))
  );
  return `2026-12-24T16:41:22+0700 signed app=lumen commit=${sha} version=${version} dmg=${image} zip=${update} program=${program} cdhash=${'c'.repeat(40)} folder=x`;
};

test('a release takes the signed files from our own Mac and all others from the build', async (t) => {
  const { signed, programs, output, list } = await release(t);
  assert.equal(await readRelease(output), VERSION);
  assert.deepEqual(
    [...SIGNED_FILES, ...BUILT_FILES, 'releases.json'].sort(),
    [...RELEASE_FILES].sort()
  );
  for (const [from, names] of [
    [signed, SIGNED_FILES],
    [programs, BUILT_FILES],
  ])
    for (const name of names)
      assert.equal(
        await readFile(join(output, name), 'utf8'),
        await readFile(join(from, name), 'utf8')
      );
  // Publishing works out the same digest that the run stored.
  const stored = join(signed, 'PROGRAMS.sha256');
  await writeFile(
    stored,
    list
      .split('\n')
      .filter((row) => !row.endsWith('  lumen-darwin-arm64'))
      .join('\n')
  );
  assert.equal(await programsDigest(output), await digest(stored));
  await writeFile(join(programs, 'install.sh'), 'changed');
  await assert.rejects(
    collect(signed, programs, `${output}-2`),
    /differ from SHA256SUMS/u
  );
  await assert.rejects(readdir(`${output}-2`), { code: 'ENOENT' });
});

test('the update feed of a release holds nothing but its version and a date', async (t) => {
  const { output } = await release(t);
  const file = join(output, 'releases.json');
  const right = await readFile(file, 'utf8');
  const read = async (text) => {
    await rm(join(output, 'SHA256SUMS'));
    await writeFile(file, text);
    await writeChecksums(output);
    return readRelease(output);
  };
  const changed = (change) => {
    const feed = JSON.parse(right);
    change(feed, feed.releases[0], feed.releases[0].updateTo);
    return `${JSON.stringify(feed, null, 2)}\n`;
  };
  assert.equal(await read(changed(() => {})), VERSION);
  for (const change of [
    (feed) => (feed.currentRelease = '0.6.5'),
    (feed) => (feed.more = 1),
    (feed) => (feed.releases = []),
    (feed, first) => feed.releases.push(first),
    (_, first) => (first.version = '0.6.5'),
    (_, first) => delete first.updateTo,
    (_, _first, to) => (to.version = '0.6.5'),
    (_, _first, to) => (to.name = '0.6.5'),
    (_, _first, to) => (to.notes = 'x'),
    (_, _first, to) => (to.url = to.url.replace('0.7.0', '0.6.5')),
    (_, _first, to) => delete to.pub_date,
    (_, _first, to) => (to.pub_date = ''),
    (_, _first, to) => (to.pub_date = 0),
    (_, _first, to) => (to.pub_date = '2026-12-24'),
    (_, _first, to) => (to.pub_date = '2026-13-24T00:00:00.000Z'),
  ])
    await assert.rejects(
      read(changed(change)),
      /does not name this version/u,
      String(change)
    );
  await assert.rejects(read(right.trim()), /does not name this version/u);
});

test('only files that our own Mac signed for this commit and version pass', async (t) => {
  const { root, output } = await release(t);
  const log = join(root, 'signatures.log');
  const seen = [];
  const check = (sha = commit, version = VERSION) =>
    checkSigned(output, sha, version, {
      log,
      check: async (...given) => seen.push(given),
    });
  const right = await line(output);
  await writeFile(log, `another line\n${right}\nmore\n`);
  await check();
  assert.deepEqual(seen, [[log, process.getuid()]]);
  await assert.rejects(check(other), /did not sign these files/u);
  await assert.rejects(check(commit, '0.7.1'), /did not sign these files/u);
  for (const text of [
    '',
    right, // Without its end the line may be incomplete.
    `${await line(output, { sha: other })}\n`,
    `${await line(output, { version: '0.6.5' })}\n`,
    `${right.replace(' signed ', ' refused ')}\n`,
    `${right.replace(' signed ', ' refused signed ')}\n`,
    `${right.replace('app=lumen', 'app=other')}\n`,
    `${right.replace(/ cdhash.*/u, '')}\n`,
  ]) {
    await writeFile(log, text);
    await assert.rejects(check(), /did not sign these files/u, text);
  }
  await writeFile(log, `${right}\n`);
  for (const name of SIGNED_FILES) {
    const before = await readFile(join(output, name));
    await appendFile(join(output, name), 'x');
    await assert.rejects(check(), /did not sign these files/u, name);
    await writeFile(join(output, name), before);
  }
  await check();
  await rm(log);
  await assert.rejects(check(), { code: 'ENOENT' });
  // The file of the test belongs to this account, so the real check refuses it.
  await writeFile(log, `${right}\n`);
  await assert.rejects(
    checkSigned(output, commit, VERSION, { log }),
    /is not protected/u
  );
});

test('a list that this account or a group could have changed is refused', async () => {
  const me = 501;
  const entry = (kind, uid = 0, mode = 0o755) => ({
    uid,
    mode,
    isFile: () => kind === 'file',
    isDirectory: () => kind === 'folder',
  });
  const good = {
    '/': entry('folder'),
    '/a': entry('folder'),
    '/a/log': entry('folder', 260, 0o755),
    '/a/log/list': entry('file', 260, 0o644),
  };
  const check = (changed = {}) => {
    const files = { ...good, ...changed };
    return checkOwner('/a/log/list', me, async (path) => files[path]);
  };
  await check();
  for (const path of Object.keys(good)) {
    const kind = path === '/a/log/list' ? 'file' : 'folder';
    for (const bad of [
      entry(kind, me),
      entry(kind, 0, 0o775),
      entry(kind, 0, 0o757),
      entry('link'),
      entry(kind === 'file' ? 'folder' : 'file'),
    ])
      await assert.rejects(check({ [path]: bad }), {
        message: `${path} is not protected`,
      });
  }
});

/** What GitHub says about a green run that made the programs of this release. */
const answers = (stored, { run = {}, jobs, name = 'PROGRAMS.sha256' } = {}) => {
  const listed = jobs ?? JOBS[UNSIGNED];
  return async (url) => {
    if (url.endsWith(`/actions/runs/${RUN}`))
      return JSON.stringify({
        path: UNSIGNED,
        event: 'workflow_dispatch',
        head_branch: 'main',
        head_sha: commit,
        status: 'completed',
        conclusion: 'success',
        ...run,
      });
    if (url.includes(`/actions/runs/${RUN}/jobs?`))
      return JSON.stringify({
        total_count: listed.length,
        jobs: listed.map((job) => ({ name: job, conclusion: 'success' })),
      });
    if (url.endsWith(`/actions/runs/${RUN}/artifacts?name=${name}`))
      return JSON.stringify({ artifacts: [{ digest: `sha256:${stored}` }] });
    throw new Error(`asked for ${url}`);
  };
};

test('a run that signs nothing is accepted only together with our own signatures', async (t) => {
  const { output } = await release(t);
  const stored = await programsDigest(output);
  let asked = 0;
  const check = (gh, signed = async () => asked++) =>
    checkRun(gh, RUN, commit, output, signed);
  await check(answers(stored));
  assert.equal(asked, 1);
  await assert.rejects(
    check(answers(stored), async () => {
      throw new Error('not signed');
    }),
    /not signed/u
  );
  // Without the second check there is no way through.
  await assert.rejects(checkRun(answers(stored), RUN, commit, output));
  for (const [gh, reason] of [
    [answers('0'.repeat(64)), /made other files/u],
    [answers(stored, { run: { head_sha: other } }), /no release of this/u],
    [answers(stored, { run: { conclusion: 'failure' } }), /is not green/u],
    ...JOBS[UNSIGNED].map((_, at) => [
      answers(stored, { jobs: JOBS[UNSIGNED].toSpliced(at, 1) }),
      /did not finish every job/u,
    ]),
  ])
    await assert.rejects(check(gh), reason);
  for (const name of BUILT_FILES) {
    const before = await readFile(join(output, name));
    await appendFile(join(output, name), 'x');
    await assert.rejects(check(answers(stored)), /made other files/u, name);
    await writeFile(join(output, name), before);
  }
  assert.equal(asked, 1);
});

test('nothing is published before our own signatures are found', async (t) => {
  const { root, output } = await release(t);
  const pair = generateKeyPairSync('ed25519');
  const log = join(root, 'signatures.log');
  const github = answers(await programsDigest(output));
  const send = () =>
    publish(output, commit, RUN, {
      key: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }),
      trusted: pair.publicKey
        .export({ type: 'spki', format: 'der' })
        .toString('base64'),
      ownMac: { log, check: async () => {} },
      gh: async (...args) => {
        if (args.some((arg) => arg.endsWith('/matching-refs/tags/lumen-')))
          throw new Error('publishing begins');
        assert.equal(args.length, 1);
        return github(...args);
      },
    });
  await writeFile(log, `${await line(output, { sha: other })}\n`);
  await assert.rejects(send(), /did not sign these files/u);
  await writeFile(log, `${await line(output)}\n`);
  await assert.rejects(send(), /publishing begins/u);
});
