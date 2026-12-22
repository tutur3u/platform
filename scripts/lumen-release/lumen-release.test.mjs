import assert from 'node:assert/strict';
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
import { publish } from './publish.mjs';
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
/** A repository that keeps what is published, and can lose one upload. */
function repository(tags = [], lose = '') {
  const releases = new Map(
    tags.map((tag) => [tag, { assets: new Map(), draft: false }])
  );
  const state = { calls: [], releases, lose };
  const add = async (release, path) => {
    const name = path.split('/').at(-1);
    release.assets.delete(name);
    if (name === state.lose) throw new Error(`lost ${name}`);
    release.assets.set(name, await digest(path));
  };
  state.gh = async (command, action, tag, ...args) => {
    if (command === 'api') {
      state.calls.push(['list']);
      assert.match(tag, /\/git\/matching-refs\/tags\/lumen-v$/u);
      return [...releases]
        .filter(([name, { draft }]) => name.startsWith('lumen-v') && !draft)
        .map(([name]) => `refs/tags/${name}\n`)
        .join('');
    }
    state.calls.push([action, tag, ...args]);
    const release = releases.get(tag);
    if (action === 'view') {
      if (!release)
        throw Object.assign(new Error('gh'), { stderr: 'release not found' });
      return JSON.stringify({
        isDraft: release.draft,
        targetCommitish: release.commit,
        assets: [...release.assets].map(([name, sum]) => ({
          name,
          state: 'uploaded',
          digest: `sha256:${sum}`,
        })),
      });
    }
    if (action === 'create') {
      assert.ok(!release, `${tag} exists`);
      const made = {
        assets: new Map(),
        commit: args[args.indexOf('--target') + 1],
        draft: args.includes('--draft'),
      };
      releases.set(tag, made);
      for (const path of args.slice(0, args.indexOf('--target')))
        await add(made, path);
    }
    if (action === 'upload') await add(release, args[0]);
    if (action === 'edit' && args.includes('--draft=false'))
      release.draft = false;
    return '';
  };
  return state;
}

test('a version is complete before anyone sees it, and never becomes the repository latest', async () => {
  await releaseFixture(async (directory) => {
    const { calls, gh, releases } = repository(['desktop-v9.0.0']);
    assert.equal(await publish(directory, commit, gh), 'lumen-v0.6.0');
    const created = calls.filter(([action]) => action === 'create');
    assert.deepEqual(
      created.map(([, tag]) => tag),
      ['lumen-v0.6.0', 'lumen-latest']
    );
    assert.ok(created[0].includes('--draft'));
    assert.ok(created[1].includes('--prerelease'));
    for (const args of calls.filter(([action]) =>
      ['create', 'edit'].includes(action)
    ))
      assert.ok(args.includes('--latest=false'));
    const shown = calls.findIndex((args) => args.includes('--draft=false'));
    const uploads = calls.filter(([action]) => action === 'upload');
    assert.ok(shown > 0 && shown < calls.indexOf(uploads[0]));
    assert.ok(uploads.at(-1)[2].endsWith('/VERSION'));
    assert.equal(releases.get('lumen-v0.6.0').draft, false);
  });
});

test('an interrupted release is finished by running it again', async () => {
  for (const lost of POINTER_FILES)
    await releaseFixture(async (directory) => {
      const store = repository(['lumen-v0.5.0']);
      const run = () => publish(directory, commit, store.gh);
      const gh = store.gh;
      store.gh = (...args) => {
        store.lose = args[1] === 'upload' ? lost : '';
        return gh(...args);
      };
      await assert.rejects(run(), /lost/u);
      assert.ok(!store.releases.get('lumen-latest').assets.has('VERSION'));
      store.gh = gh;
      store.lose = '';
      await run();
      assert.deepEqual(
        [...store.releases.get('lumen-latest').assets.keys()].sort(),
        [...POINTER_FILES].sort()
      );
    });
  await releaseFixture(async (directory) => {
    const { gh, releases } = repository([], 'install.sh');
    await assert.rejects(publish(directory, commit, gh), /lost/u);
    assert.equal(releases.get('lumen-v0.6.0').draft, true);
    await assert.rejects(publish(directory, commit, gh), /unfinished draft/u);
  });
});

test('a failed lookup never counts as an unpublished version', async () => {
  for (const failing of ['api', 'view'])
    await releaseFixture(async (directory) => {
      const { calls, gh } = repository();
      const broken = async (...args) => {
        if (args.includes(failing))
          throw Object.assign(new Error('gh'), { stderr: 'HTTP 502' });
        return gh(...args);
      };
      await assert.rejects(publish(directory, commit, broken), /gh/u);
      assert.ok(calls.every(([action]) => action === 'list'));
    });
});

test('an older version, changed files and another feed are refused', async () => {
  const writes = ({ calls }) =>
    calls.filter(([action]) => !['list', 'view'].includes(action)).length;
  for (const tag of ['lumen-v0.6.1', 'lumen-v0.10.0', 'lumen-v1.0.0'])
    await releaseFixture(async (directory) => {
      const store = repository([tag]);
      await assert.rejects(
        publish(directory, commit, store.gh),
        /already published/u
      );
      assert.equal(writes(store), 0);
    });
  await releaseFixture(async (directory) => {
    const store = repository();
    await publish(directory, commit, store.gh);
    const before = writes(store);
    await assert.rejects(
      publish(directory, 'b'.repeat(40), store.gh),
      /other files/u
    );
    store.releases.get('lumen-v0.6.0').assets.set('install.sh', 'changed');
    await assert.rejects(publish(directory, commit, store.gh), /other files/u);
    assert.equal(writes(store), before);
  });
  await releaseFixture(async (directory) => {
    const { calls, gh } = repository();
    await assert.rejects(publish(directory, 'main', gh), /full commit/u);
    await writeFile(join(directory, 'install.sh'), 'changed');
    await assert.rejects(publish(directory, commit, gh), /differ/u);
    await rm(join(directory, 'SHA256SUMS'));
    await writeFile(
      join(directory, 'releases.json'),
      JSON.stringify(updateFeed('0.5.0', ''))
    );
    await writeChecksums(directory);
    await assert.rejects(publish(directory, commit, gh), /does not name/u);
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
