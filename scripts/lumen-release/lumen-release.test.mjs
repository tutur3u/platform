import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  fixture,
  prepareFixture,
  validIdentities,
  withMacosSigning,
} from '../desktop-deployment/developer-id-fixture.mjs';
import { publish, signature } from './publish.mjs';
import {
  digest,
  POINTER_FILES,
  RELEASE_FILES,
  updateFeed,
  writeChecksums,
} from './release-files.mjs';

const identifier = 'com.tuturuuu.lumen';
const entitlements = join(import.meta.dirname, 'entitlements.plist');
const signedEntitlements = await readFile(entitlements, 'utf8');
const mach = Buffer.from([0xcf, 0xfa, 0xed, 0xfe]);

async function signFixture({
  request = {},
  details = `Identifier=${identifier}\nTeamIdentifier=TEAM123456\n`,
  signed = signedEntitlements,
  status = 'Accepted',
} = {}) {
  const commands = [];
  let failure;
  await fixture(async (directory) => {
    const app = join(directory, 'Lumen.app');
    await prepareFixture(app, identifier);
    const contents = join(app, 'Contents');
    const framework = join(contents, 'Frameworks/Electron Framework.framework');
    const helper = join(contents, 'Frameworks/Electron Helper.app');
    const resources = join(contents, 'Resources/app');
    for (const path of [framework, helper, resources, join(contents, 'MacOS')])
      await mkdir(path, { recursive: true });
    for (const path of [
      join(framework, 'library.dylib'),
      join(helper, 'Electron Helper'),
      join(resources, 'lumen-darwin-arm64'),
      join(contents, 'MacOS/Lumen'),
    ])
      await writeFile(path, mach);
    await symlink('library.dylib', join(framework, 'Current'));
    try {
      await withMacosSigning(
        async (signer) => {
          await signer.signStandaloneApp(app, {
            identifier,
            entitlements,
            ...request,
          });
          await signer.notarize(join(directory, 'Lumen.dmg'));
          signer.stapleApp(app);
        },
        {
          execute(command, args) {
            commands.push([
              command,
              ...args.map((item) => item.replace(directory, '')),
            ]);
            if (args[0] === 'find-identity') return validIdentities;
            if (args[0] === 'notarytool') return JSON.stringify({ status });
            return '';
          },
          inspect: (_command, args) =>
            args.includes('--entitlements')
              ? { status: 0, stdout: signed, stderr: '' }
              : { status: 0, stderr: details },
        }
      );
    } catch (error) {
      failure = error;
    }
  });
  const signedPaths = commands
    .filter(([command, first]) => command === 'codesign' && first === '--force')
    .map((args) => [args.at(-1), args.includes('--entitlements')]);
  return { commands, failure, signedPaths };
}

test('every executable is signed inside out and only executables get entitlements', async () => {
  const { commands, failure, signedPaths } = await signFixture();
  assert.equal(failure, undefined);
  const granted = Object.fromEntries(signedPaths);
  const frameworks = '/Lumen.app/Contents/Frameworks';
  assert.equal(granted[`${frameworks}/Electron Framework.framework`], false);
  assert.equal(
    granted[`${frameworks}/Electron Framework.framework/library.dylib`],
    false
  );
  assert.equal(granted[`${frameworks}/Electron Helper.app`], true);
  assert.equal(
    granted['/Lumen.app/Contents/Resources/app/lumen-darwin-arm64'],
    true
  );
  assert.deepEqual(signedPaths.slice(-2), [
    ['/Lumen.app', true],
    ['/Lumen.dmg', false],
  ]);
  assert.ok(!signedPaths.some(([path]) => path.endsWith('/Current')));
  assert.ok(
    commands.some(
      ([command, ...args]) =>
        command === 'spctl' &&
        args.includes('execute') &&
        args.at(-1) === '/Lumen.app'
    )
  );
  // The provisioning profile belongs to another app.
  assert.ok(!commands.some((args) => args.join().includes('provisionprofile')));
});

test('an unexpected identity, entitlement or notary result stops the release', async () => {
  for (const options of [
    { request: { identifier: 'com.tuturuuu.app.mobile' } },
    { request: { identifier: 'com.example.lumen' } },
    { details: `Identifier=${identifier}\nTeamIdentifier=OTHER12345\n` },
    {
      details: 'Identifier=com.tuturuuu.other\nTeamIdentifier=TEAM123456\n',
    },
    {
      signed: signedEntitlements.replace(
        'com.apple.security.cs.allow-jit',
        'com.apple.security.get-task-allow'
      ),
    },
    { status: 'Invalid' },
  ]) {
    const { commands, failure } = await signFixture(options);
    assert.match(failure?.message ?? '', /^macOS signing failed at /u);
    assert.ok(!commands.some((args) => args.includes('staple')));
  }
});

test('the update feed names exactly the published version', () => {
  const feed = updateFeed('0.5.0', '2026-12-22T00:00:00.000Z');
  assert.equal(feed.currentRelease, '0.5.0');
  assert.equal(
    feed.releases[0].updateTo.url,
    'https://github.com/tutur3u/platform/releases/download/lumen-v0.5.0/Lumen-macos-arm64.zip'
  );
  for (const version of ['v0.5.0', '0.5', '0.05.0', '0.5.0/..'])
    assert.throws(() => updateFeed(version, ''));
});

test('checksums cover the complete set of files and refuse anything else', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'lumen-release-'));
  try {
    for (const name of RELEASE_FILES)
      await writeFile(join(directory, name), name);
    await writeFile(join(directory, 'extra'), '');
    await assert.rejects(writeChecksums(directory));
    await rm(join(directory, 'extra'));
    await writeChecksums(directory);
    const sums = await readFile(join(directory, 'SHA256SUMS'), 'utf8');
    assert.equal(sums.trim().split('\n').length, RELEASE_FILES.length);
    assert.match(sums, /^[0-9a-f]{64} {2}Lumen-macos-arm64\.dmg\n/u);
  } finally {
    await rm(directory, { recursive: true });
  }
});

async function releaseFixture(use, version = '0.6.0') {
  const directory = await mkdtemp(join(tmpdir(), 'lumen-publish-'));
  try {
    for (const name of RELEASE_FILES)
      await writeFile(join(directory, name), name);
    await writeFile(join(directory, 'VERSION'), `${version}\n`);
    await writeFile(
      join(directory, 'releases.json'),
      JSON.stringify(updateFeed(version, '2026-12-22T00:00:00.000Z'))
    );
    await writeChecksums(directory);
    await use(directory);
  } finally {
    await rm(directory, { recursive: true });
  }
}
const commit = 'a'.repeat(40);
const pair = generateKeyPairSync('ed25519');
const key = pair.privateKey.export({ type: 'pkcs8', format: 'pem' });
const trusted = pair.publicKey
  .export({ type: 'spki', format: 'der' })
  .toString('base64');
const other = 'b'.repeat(40);
/** GitHub's release API, which can fail any one request. */
function repository(tagged = {}) {
  let ids = 0;
  const releases = new Map();
  const refs = new Map(Object.entries(tagged));
  const state = { calls: [], releases, refs, fail: () => false };
  const add = (fields) => {
    const release = { id: ++ids, assets: [], ...fields };
    releases.set(release.id, release);
    if (!release.draft && !refs.has(release.tag_name))
      refs.set(release.tag_name, release.target_commitish);
    return release;
  };
  for (const tag_name of refs.keys()) add({ tag_name });
  const owner = (id) =>
    [...releases.values()].find(({ assets }) =>
      assets.some((asset) => asset.id === id)
    );
  state.named = (tag) =>
    [...releases.values()].find(
      (release) => release.tag_name === tag && !release.draft
    );
  state.gh = async (...args) => {
    const at = args.indexOf('--method');
    const method = at < 0 ? 'GET' : args[at + 1];
    const url = args.find((arg) => /^(?:repos|https:)/u.test(arg));
    const fields = Object.fromEntries(
      args.flatMap((arg, index) => {
        if (!['-f', '-F'].includes(arg)) return [];
        const [, name, value] = /^(\w+)=(.*)$/su.exec(args[index + 1]);
        return [[name, arg === '-F' ? JSON.parse(value) : value]];
      })
    );
    const call = { method, url, fields };
    state.calls.push(call);
    if (state.fail(call))
      throw Object.assign(new Error('lost'), { stderr: 'HTTP 502' });
    if (url.endsWith('/git/matching-refs/tags/lumen-'))
      return [...refs]
        .filter(([name]) => name.startsWith('lumen-'))
        .map(([name, sha]) => `refs/tags/${name} ${sha}\n`)
        .join('');
    const tag = /\/releases\/tags\/(.+)$/u.exec(url)?.[1];
    if (tag) {
      if (!state.named(tag))
        throw Object.assign(new Error('gone'), { stderr: 'HTTP 404' });
      return JSON.stringify(state.named(tag));
    }
    if (method === 'POST' && url.endsWith('/releases'))
      return JSON.stringify(add(fields));
    const [, release, name] =
      /\/releases\/(\d+)\/assets\?name=(.+)$/u.exec(url) ?? [];
    if (name) {
      const { assets } = releases.get(Number(release));
      assert.ok(!assets.some((asset) => asset.name === name), 'name in use');
      const sum = await digest(args[args.indexOf('--input') + 1]);
      const asset = {
        id: ++ids,
        name,
        state: 'uploaded',
        digest: `sha256:${sum}`,
      };
      assets.push(asset);
      return JSON.stringify(asset);
    }
    const id = Number(url.split('/').at(-1));
    if (url.includes('/assets/')) {
      const { assets } = owner(id);
      const index = assets.findIndex((asset) => asset.id === id);
      if (method === 'DELETE') assets.splice(index, 1);
      else Object.assign(assets[index], fields);
      return '';
    }
    const edited = Object.assign(releases.get(id), fields);
    if (!edited.draft && !refs.has(edited.tag_name))
      refs.set(edited.tag_name, edited.target_commitish);
    return JSON.stringify(edited);
  };
  return state;
}
const names = (release) => release.assets.map(({ name }) => name).sort();
const writes = ({ calls }) =>
  calls.filter(({ method }) => method !== 'GET').length;

test('a version is complete before anyone sees it, and never becomes the repository latest', async () => {
  await releaseFixture(async (directory) => {
    const store = repository({ 'desktop-v9.0.0': other });
    assert.equal(
      await publish(directory, commit, { key, trusted, gh: store.gh }),
      'lumen-v0.6.0'
    );
    const release = store.named('lumen-v0.6.0');
    assert.deepEqual(
      names(release),
      ['SHA256SUMS', 'SHA256SUMS.sig', ...RELEASE_FILES].sort()
    );
    assert.equal(store.refs.get('lumen-v0.6.0'), commit);
    const pointer = store.named('lumen-latest');
    assert.equal(pointer.prerelease, true);
    assert.deepEqual(names(pointer), [...POINTER_FILES].sort());
    const shown = store.calls.findIndex(({ fields }) => fields.draft === false);
    const last = store.calls.findLastIndex(({ url }) =>
      url.includes(`/releases/${release.id}/assets`)
    );
    assert.ok(last > 0 && last < shown);
    for (const { url, fields } of store.calls)
      if (fields.tag_name || /\/releases\/\d+$/u.test(url))
        assert.equal(fields.make_latest, 'false');
    const renamed = store.calls.filter(
      ({ fields }) => fields.name === 'VERSION'
    );
    assert.equal(store.calls.indexOf(renamed[0]), store.calls.length - 2);
  });
});

test('a failure at any request is finished by running it again', async () => {
  await releaseFixture(async (directory) => {
    const whole = repository({ 'lumen-v0.5.0': other });
    await publish(directory, commit, { key, trusted, gh: whole.gh });
    for (let stop = 0; stop < whole.calls.length; stop++) {
      const store = repository({ 'lumen-v0.5.0': other });
      store.fail = () => store.calls.length === stop + 1;
      await assert.rejects(
        publish(directory, commit, { key, trusted, gh: store.gh }),
        /lost/u
      );
      store.fail = () => false;
      const drafts = [...store.releases.values()].filter(({ draft }) => draft);
      await publish(directory, commit, { key, trusted, gh: store.gh });
      assert.deepEqual(
        names(store.named('lumen-v0.6.0')),
        ['SHA256SUMS', 'SHA256SUMS.sig', ...RELEASE_FILES].sort()
      );
      assert.deepEqual(
        names(store.named('lumen-latest')),
        [...POINTER_FILES].sort()
      );
      for (const draft of drafts) assert.equal(draft.draft, true);
    }
  });
});

test('an older version, another commit, unclear releases and other files are refused', async () => {
  for (const [tagged, reason] of [
    [{ 'lumen-v0.6.1': commit }, /already published/u],
    [{ 'lumen-v0.10.0': commit }, /already published/u],
    [{ 'lumen-v0.6.0': other }, /another commit/u],
    [{ 'lumen-v0.6.0': commit }, /other files/u],
  ])
    await releaseFixture(async (directory) => {
      const store = repository(tagged);
      await assert.rejects(
        publish(directory, commit, { key, trusted, gh: store.gh }),
        reason
      );
      assert.equal(writes(store), 0);
    });
  for (const tag of ['lumen-v0.6.0', 'lumen-latest'])
    await releaseFixture(async (directory) => {
      const store = repository({ [tag]: commit });
      store.releases.clear();
      await assert.rejects(
        publish(directory, commit, { key, trusted, gh: store.gh }),
        /gone/u
      );
      assert.equal(writes(store), 0);
    });
  await releaseFixture(async (directory) => {
    const store = repository();
    const gh = async (...args) => {
      const reply = await store.gh(...args);
      return reply.replace('"state":"uploaded"', '"state":"starter"');
    };
    await assert.rejects(
      publish(directory, commit, { key, trusted, gh }),
      /not stored/u
    );
    assert.equal(store.named('lumen-v0.6.0'), undefined);
  });
  await releaseFixture(async (directory) => {
    const { calls, gh } = repository();
    await assert.rejects(
      publish(directory, 'main', { key, trusted, gh }),
      /full commit/u
    );
    await writeFile(join(directory, 'install.sh'), 'changed');
    await assert.rejects(
      publish(directory, commit, { key, trusted, gh }),
      /differ/u
    );
    await rm(join(directory, 'SHA256SUMS'));
    await writeFile(
      join(directory, 'releases.json'),
      JSON.stringify(updateFeed('0.5.0', ''))
    );
    await writeChecksums(directory);
    await assert.rejects(
      publish(directory, commit, { key, trusted, gh }),
      /does not name/u
    );
    assert.equal(calls.length, 0);
  });
});

test('the signature covers one version and needs the key that installed copies trust', async () => {
  await releaseFixture(async (directory) => {
    const made = await signature(directory, '0.6.0', key, trusted);
    const sums = await readFile(join(directory, 'SHA256SUMS'), 'utf8');
    const valid = (text) =>
      verify(
        null,
        Buffer.from(text),
        pair.publicKey,
        Buffer.from(made, 'base64')
      );
    assert.ok(valid(`lumen 0.6.0\n${sums}`));
    assert.ok(!valid(`lumen 0.7.0\n${sums}`));
    const { calls, gh } = repository();
    await assert.rejects(
      publish(directory, commit, { key, gh }),
      /do not trust/u
    );
    assert.equal(calls.length, 0);
  });
});

const workflow = await readFile(
  new URL('../../.github/workflows/lumen-release.yaml', import.meta.url),
  'utf8'
);
const [build, sign] = workflow.split('\n  build:\n')[1].split('\n  sign:\n');

test('only a chosen commit on main is released, by hand', () => {
  const on = workflow.split('\non:\n')[1].split('\npermissions:')[0];
  assert.deepEqual(on.match(/^ {2}\w+/gmu), ['  workflow_dispatch']);
  for (const job of [build, sign]) {
    const condition = job.match(/^ {4}if: (.+)$/mu)[1];
    assert.match(condition, /github\.ref == 'refs\/heads\/main'/u);
    assert.match(condition, /github\.repository == 'tutur3u\/platform'/u);
  }
  assert.match(build, /github\.sha == inputs\.expected_sha/u);
  assert.match(workflow, /^permissions:\n {2}contents: read\n\n/mu);
  assert.doesNotMatch(workflow, /: write/u);
  assert.equal(
    workflow.split('persist-credentials: false').length,
    workflow.split('actions/checkout@').length
  );
});

test('every checkout takes the commit of the run, from this repository', () => {
  const checkouts = workflow
    .split('\n      - ')
    .filter((step) => step.includes('actions/checkout@'));
  assert.equal(checkouts.length, 2);
  for (const step of checkouts) {
    const [, given] = step.split('\n        with:\n');
    assert.deepEqual(
      given.match(/^ {10}[\w-]+(?=:)/gmu).map((name) => name.trim()),
      ['persist-credentials']
    );
  }
});

test('credentials reach one step of a job that runs no dependency code', () => {
  assert.doesNotMatch(build, /secrets\.|vars\.|environment:/u);
  assert.match(sign, /^ {4}environment: desktop-beta$/mu);
  const steps = sign.split('\n      - ');
  const privileged = steps.filter((step) => /secrets\./u.test(step));
  assert.equal(privileged.length, 1);
  assert.match(
    privileged[0],
    /\n {8}run: node scripts\/lumen-release\/sign\.mjs$/u
  );
  assert.deepEqual(sign.match(/^ {8}run: .+$/gmu), [
    '        run: node scripts/lumen-release/sign.mjs',
  ]);
  for (const [, reference] of workflow.matchAll(/uses: (\S+)/gu))
    assert.match(reference, /^actions\/[\w-]+@[0-9a-f]{40}$/u);
});
