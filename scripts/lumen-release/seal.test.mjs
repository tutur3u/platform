import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { constants, generateKeyPairSync, privateDecrypt } from 'node:crypto';
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  digest,
  feedText,
  RELEASE_FILES,
  writeChecksums,
} from './release-files.mjs';
import { encrypt, readPublicKey, SEALED, seal, unseal } from './seal.mjs';

const VERSION = '1.2.3';
const COMMIT = 'a'.repeat(40);
const MARK = 'text that nobody may read in the sealed file';
const NAMES = ['SHA256SUMS', ...RELEASE_FILES];
const publicKeyEncoding = { type: 'spki', format: 'pem' };
const privateKeyEncoding = { type: 'pkcs8', format: 'pem' };
const pair = (modulusLength = 3072) =>
  generateKeyPairSync('rsa', {
    modulusLength,
    publicKeyEncoding,
    privateKeyEncoding,
  });
const [own, other] = [pair(), pair()];
/** The bytes before the archive with a key of 3072 bits: line, length, key, nonce. */
const HEAD = 23 + 2 + 384 + 12;

/** A complete set of invented release files. */
async function files(folder, version = VERSION) {
  await mkdir(folder);
  for (const name of RELEASE_FILES)
    await writeFile(join(folder, name), `${name}: ${MARK}\n`.repeat(2000));
  await writeFile(join(folder, 'VERSION'), `${version}\n`);
  await writeFile(
    join(folder, 'releases.json'),
    feedText(version, new Date('2026-01-02T03:04:05.000Z'))
  );
  await writeChecksums(folder);
  return `sha256:${await digest(join(folder, 'SHA256SUMS'))}`;
}

/** Invented release files, the keys beside them, and both commands. */
async function release(t) {
  const temp = await mkdtemp(join(tmpdir(), 'lumen-seal-test-'));
  t.after(() => rm(temp, { recursive: true }));
  const at = (name) => join(temp, name);
  const sums = await files(at('release'));
  await writeFile(at('public.pem'), own.publicKey);
  await writeFile(at('private.pem'), own.privateKey);
  return {
    at,
    sums,
    sealed: join(at('store'), SEALED),
    left: async () => (await readdir(temp)).sort(),
    seal: (output = 'store') =>
      seal(at('release'), COMMIT, at(output), at('public.pem')),
    open: (changed) =>
      unseal(
        join(at('store'), SEALED),
        at('private.pem'),
        { version: VERSION, commit: COMMIT, sums, ...changed },
        at('opened')
      ),
  };
}

test('a sealed release opens to the same files, and shows none of them', async (t) => {
  const { at, sealed, left, ...run } = await release(t);
  assert.equal(await run.seal(), VERSION);
  assert.deepEqual(await readdir(at('store')), [SEALED]);
  const bytes = await readFile(sealed);
  for (const text of [MARK, VERSION, COMMIT, ...NAMES])
    assert.ok(!bytes.includes(text), text);
  assert.equal(await run.open(), VERSION);
  assert.deepEqual((await readdir(at('opened'))).sort(), NAMES.toSorted());
  for (const name of NAMES) {
    const file = join(at('opened'), name);
    assert.deepEqual(
      await readFile(file),
      await readFile(join(at('release'), name))
    );
    assert.equal((await stat(file)).mode & 0o777, 0o600, name);
  }
  assert.equal((await stat(at('opened'))).mode & 0o777, 0o700);
  assert.deepEqual(await left(), [
    'opened',
    'private.pem',
    'public.pem',
    'release',
    'store',
  ]);
  // An earlier folder is never written into.
  await assert.rejects(run.seal(), /exists already/u);
  await assert.rejects(run.open(), /exists already/u);
});

test('each time there is another key and another nonce', async (t) => {
  const { at, sealed, seal } = await release(t);
  await seal();
  await seal('again');
  const [first, second] = [sealed, join(at('again'), SEALED)];
  const [a, b] = [await readFile(first), await readFile(second)];
  assert.equal(a.length, b.length);
  for (const [from, to] of [
    [25, 409],
    [409, HEAD],
    [HEAD, HEAD + 32],
    [a.length - 16, a.length],
  ])
    assert.notDeepEqual(a.subarray(from, to), b.subarray(from, to));
  const [one, two] = [a, b].map((bytes) =>
    privateDecrypt(
      {
        key: own.privateKey,
        padding: constants.RSA_PKCS1_OAEP_PADDING,
        oaepHash: 'sha256',
      },
      bytes.subarray(25, 409)
    )
  );
  assert.equal(one.length, 32);
  assert.notDeepEqual(one, two);
});

test('a changed file is refused wherever it was changed, and leaves nothing', async (t) => {
  const { sealed, left, seal, open } = await release(t);
  await seal();
  const good = await readFile(sealed);
  const before = await left();
  const refused = async (bytes, about) => {
    await writeFile(sealed, bytes);
    await assert.rejects(
      open(),
      /Not a sealed release|Changed, or sealed for another key/u,
      about
    );
    assert.deepEqual(await left(), before, about);
  };
  const middle = Math.floor(good.length / 2);
  for (const [about, at] of Object.entries({
    'the first line': 0,
    'the length of the key': 24,
    'the sealed key': 100,
    'the nonce': 410,
    'the first byte of the archive': HEAD,
    'the middle of the archive': middle,
    'the tag': good.length - 1,
  })) {
    const bytes = Buffer.from(good);
    bytes[at] ^= 1;
    await refused(bytes, about);
  }
  await refused(good.subarray(0, -1), 'one byte less');
  await refused(good.subarray(0, middle), 'half of it');
  await refused(good.subarray(0, HEAD + 9), 'hardly more than its start');
  await refused(Buffer.concat([good, Buffer.from('x')]), 'one byte more');
  await refused(Buffer.alloc(0), 'empty');
});

test('a sealed file opens only with its key, as its version, commit and run', async (t) => {
  const { at, left, seal, open } = await release(t);
  await seal();
  const before = await left();
  const refused = async (reason, changed) => {
    await assert.rejects(open(changed), reason);
    assert.deepEqual(await left(), before);
  };
  await refused(/another key or release/u, { version: '1.2.4' });
  await refused(/another key or release/u, { commit: 'b'.repeat(40) });
  await refused(/not the files of the run/u, {
    sums: `sha256:${'0'.repeat(64)}`,
  });
  await refused(/Pass the version/u, { version: '' });
  await refused(/Pass the full SHA/u, { commit: COMMIT.slice(1) });
  for (const sums of [undefined, '', 'null', '0'.repeat(64)])
    await refused(/Pass the digest/u, { sums });
  await writeFile(at('private.pem'), other.privateKey);
  await refused(/another key or release/u);
  await writeFile(at('private.pem'), own.publicKey);
  await refused(/./u);
});

test('an archive with anything but the release files is refused', async (t) => {
  const { at, sums, sealed, left, open } = await release(t);
  const key = await readPublicKey(at('public.pem'));
  await mkdir(at('store'));
  await writeFile(join(at('release'), 'more'), 'more');
  const before = await left();
  // Whoever has the public key can seal any archive.
  const refused = async (reason, names, changed) => {
    const archive = join(at('store'), 'archive');
    execFileSync('tar', ['-cf', archive, '-C', at('release'), ...names], {
      env: { ...process.env, COPYFILE_DISABLE: '1' },
    });
    await rm(sealed, { force: true });
    await encrypt(archive, sealed, key, {
      version: VERSION,
      commit: COMMIT,
      ...changed,
    });
    await assert.rejects(open(changed), reason);
    assert.deepEqual(await left(), before);
  };
  const names = /Unexpected files in the archive/u;
  await refused(names, [...NAMES, 'more']);
  await refused(names, NAMES.slice(0, -1));
  await refused(names, [...NAMES, NAMES[0]]);
  // The right names, but the files of another version.
  await refused(/of another version/u, NAMES, { version: '1.2.4' });
  // One file is changed after the list was made.
  const script = join(at('release'), 'install.sh');
  await writeFile(script, 'changed');
  await refused(/differ from SHA256SUMS/u, NAMES);
  // One is a link to a file outside.
  await rm(script);
  await symlink('../private.pem', script);
  await refused(/install\.sh is not a regular file/u, NAMES);
  assert.match(sums, /^sha256:/u);
});

test('sealing that fails stores nothing', async (t) => {
  const { at, left, seal: seals } = await release(t);
  const before = await left();
  const fails = async (reason) => {
    await assert.rejects(seals(), reason);
    assert.deepEqual(await left(), before);
  };
  const elliptic = generateKeyPairSync('ed25519', {
    publicKeyEncoding,
    privateKeyEncoding,
  });
  for (const [key, reason] of [
    ['', /one public key/u],
    [own.privateKey, /one public key/u],
    [own.publicKey + own.privateKey, /one public key/u],
    [pair(2048).publicKey, /at least 3072 bits/u],
    [elliptic.publicKey, /at least 3072 bits/u],
  ]) {
    await writeFile(at('public.pem'), key);
    await fails(reason);
  }
  await writeFile(at('public.pem'), own.publicKey);
  for (const commit of ['', 'main', COMMIT.slice(1)])
    await assert.rejects(
      seal(at('release'), commit, at('store'), at('public.pem')),
      /Pass the full SHA/u
    );
  await assert.rejects(
    seal(at('release'), COMMIT, at('store'), at('none.pem')),
    /ENOENT/u
  );
  const file = (name) => join(at('release'), name);
  await writeFile(file('more'), 'more');
  await fails(/Unexpected set of release files/u);
  await rm(file('more'));
  await writeFile(file('install.sh'), 'changed');
  await fails(/differ from SHA256SUMS/u);
  await rm(file('install.sh'));
  await fails(/Unexpected set of release files/u);
});

test('the command fails when it is incomplete or breaks off', async (t) => {
  const { at, sealed, left, seal: seals } = await release(t);
  const module = new URL('seal.mjs', import.meta.url);
  const script = fileURLToPath(module);
  for (const args of [
    [],
    ['constructor'],
    ['seal', at('release'), COMMIT],
    ['seal', at('release'), COMMIT, ''],
    ['open', sealed, at('private.pem'), at('opened')],
  ]) {
    const done = spawnSync(process.execPath, [script, ...args], {
      encoding: 'utf8',
    });
    assert.notEqual(done.status, 0);
    assert.match(done.stderr, /Usage: seal\.mjs/u);
  }
  // The disk takes the whole archive, but not the sealed file, which is longer.
  // Bash counts the limit in blocks of 1024 bytes.
  await seals('measured');
  const before = await left();
  const { size } = await stat(join(at('measured'), SEALED));
  const blocks = (size - HEAD - 16) / 1024;
  assert.ok(Number.isInteger(blocks));
  const inside = `import(process.argv[1]).then(({ seal }) => seal(...process.argv.slice(2)))`;
  const limited = (limit) =>
    spawnSync(
      '/bin/bash',
      [
        '-c',
        `ulimit -f ${limit} && exec "$@"`,
        'bash',
        process.execPath,
        '-e',
        inside,
        module.href,
        at('release'),
        COMMIT,
        at('store'),
        at('public.pem'),
      ],
      { encoding: 'utf8' }
    );
  const broken = limited(blocks);
  assert.notEqual(broken.status, 0);
  assert.match(broken.stderr, /EFBIG/u);
  assert.deepEqual(await left(), before);
  const whole = limited(blocks + 1);
  assert.equal(whole.status, 0, whole.stderr);
  assert.deepEqual(await readdir(at('store')), [SEALED]);
});

const workflows = new URL('../../.github/workflows/', import.meta.url);
const STORED = `\${{ runner.temp }}/lumen-sealed/${SEALED}`;
const SUMS = '${{ runner.temp }}/lumen-release/SHA256SUMS';
const COMMAND =
  'node scripts/lumen-release/seal.mjs seal "$RUNNER_TEMP/lumen-release" "$GITHUB_SHA" "$RUNNER_TEMP/lumen-sealed"';

/** Throws unless the signing job stores the sealed file and the checksums only. */
function storesOnlySealed(workflow) {
  const jobs = workflow.split('\njobs:\n')[1].split(/^ {2}(?=[\w-]+:$)/mu);
  const signing = jobs.filter((job) => job.includes('/sign.mjs'));
  assert.equal(signing.length, 1);
  const [job] = signing;
  const steps = job.split('\n      - ').slice(1);
  const at = (text) => {
    const found = steps.filter((step) => step.includes(text));
    assert.equal(found.length, 1, text);
    return steps.indexOf(found[0]);
  };
  const seals = at('lumen-release/seal.mjs');
  assert.equal(seals, at('lumen-release/sign.mjs') + 1);
  assert.deepEqual(steps[seals].split('\n').slice(0, 2), [
    'name: Seal the signed files',
    `        run: ${COMMAND}`,
  ]);
  // Only comments may follow in that step, so it has no condition or credential.
  for (const line of steps[seals].split('\n').slice(2))
    assert.match(line, /^ +#/u);
  // After it there are two uploads and nothing else.
  const uploads = steps.slice(seals + 1);
  assert.deepEqual(
    uploads.map((step) => step.match(/^ {10}path: (.*)$/mu)?.[1]),
    [STORED, SUMS]
  );
  for (const step of uploads) {
    assert.match(step, /^uses: actions\/upload-artifact@/u);
    assert.match(step, /\n {10}if-no-files-found: error\n/u);
    assert.doesNotMatch(step, /\n {8}(?:if|continue-on-error|env):/u);
  }
  // Before it nothing can store a file.
  for (const step of steps.slice(0, seals)) {
    // An action may stand on any line, also below the name of its step.
    for (const [, action] of step.matchAll(/\buses\b(.*)/gu))
      assert.match(
        action,
        /^: actions\/(?:checkout|setup-node|download-artifact)@[0-9a-f]{40}(?: #.*)?$/u
      );
    assert.doesNotMatch(step, /\bgh |--upload-file|--data|--form/u);
  }
  assert.doesNotMatch(job, /always\(\)|failure\(\)|cancelled\(\)/u);
}

test('every workflow that signs stores the signed files only sealed', async () => {
  const signing = [];
  for (const name of (await readdir(workflows)).sort()) {
    const text = await readFile(new URL(name, workflows), 'utf8');
    if (text.includes('lumen-release/sign.mjs')) signing.push([name, text]);
  }
  assert.deepEqual(
    signing.map(([name]) => name),
    ['lumen-linux-release.yaml', 'lumen-release.yaml']
  );
  for (const [name, text] of signing) {
    storesOnlySealed(text);
    const more = `\n      - uses: actions/upload-artifact@${'a'.repeat(40)}\n        with:\n          path: `;
    const app = '${{ runner.temp }}/lumen-release/Lumen-macos-arm64.zip';
    const sealing = '      - name: Seal the signed files\n';
    const changed = {
      'the open folder': text.replace(
        STORED,
        '${{ runner.temp }}/lumen-release/'
      ),
      'the app beside the sealed file': text.replace(
        STORED,
        `|\n            ${STORED}\n            ${app}`
      ),
      'the app instead of the checksums': text.replace(SUMS, app),
      'one more upload': `${text.trimEnd()}${more}${app}\n`,
      'an upload before': text.replace(
        sealing,
        `${more.slice(1)}${app}\n${sealing}`
      ),
      'a cache': text.replace(
        sealing,
        `      - uses: actions/cache@${'a'.repeat(40)}\n${sealing}`
      ),
      'a named cache before signing': text.replace(
        '      - name: Sign, notarize and verify\n',
        `      - name: Keep\n        uses: actions/cache@${'a'.repeat(40)}\n        with:\n          path: \${{ runner.temp }}/lumen-release/\n$&`
      ),
      'an action in quotes': text.replace(
        sealing,
        `      - name: Keep\n        "uses": actions/cache@${'a'.repeat(40)}\n${sealing}`
      ),
      'no sealing': text.replace(COMMAND, 'true'),
      'sealing that may fail': text.replace(COMMAND, `${COMMAND} || true`),
      'sealing on a condition': text.replace(
        COMMAND,
        `${COMMAND}\n        if: github.event_name == 'push'`
      ),
      'an upload after a failure': text.replace(
        / {8}with:\n {10}name: lumen-release-v/u,
        '        if: always()\n$&'
      ),
    };
    for (const [about, less] of Object.entries(changed)) {
      assert.notEqual(less, text, about);
      assert.throws(
        () => storesOnlySealed(less),
        undefined,
        `${name}: ${about}`
      );
    }
  }
});
