import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  appendFileSync,
  copyFileSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ENTITLEMENTS, IDENTIFIER, PRODUCT } from '../verify/app-info.mjs';
import {
  assertEntitlementsFile,
  assertRequirement,
  TEAM,
} from '../verify/signature.mjs';
import { command, options, withSigner } from './commands.mjs';

let stage = 'gate';
const here = import.meta.dirname;
const native = join(here, '../native');
const versions = ['A', 'B', 'other'];
const digest = (value) => createHash('sha256').update(value).digest('hex');
const exists = (path) => lstatSync(path, { throwIfNoEntry: false });
const bundle = (root, name) => join(root, name, PRODUCT + '.app');
const binary = (app) => join(app, 'Contents/MacOS', PRODUCT);
const store = (root) => join(root, 'Library/Keychains/trial.keychain-db');
const temporarySigner = (root) => join(root, 'control.keychain-db');
const signer = (root) => join(root, '../desktop-signing.keychain-db');
const write = (file, data) =>
  writeFileSync(file, data, { flag: 'wx', mode: 0o600 });

function gate(signing = false) {
  const env = process.env;
  assert.equal(process.platform, 'darwin');
  assert.equal(process.arch, 'arm64');
  assert.equal(userInfo().username, 'runner');
  assert.ok(process.getuid() && process.geteuid() === process.getuid());
  assert.equal(env.GITHUB_ACTIONS, 'true');
  assert.equal(env.RUNNER_ENVIRONMENT, 'github-hosted');
  assert.notEqual(env.RUNNER_DEBUG, '1');
  assert.equal(env.GITHUB_JOB, 'canary-sign');
  assert.equal(env.GITHUB_REPOSITORY, 'tutur3u/platform');
  assert.equal(env.GITHUB_REF, 'refs/heads/main');
  assert.equal(env.GITHUB_REF_PROTECTED, 'true');
  assert.equal(env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  assert.equal(env.GITHUB_RUN_ATTEMPT, '1');
  assert.equal(env.CANARY_SIGNED_TRIAL, 'true');
  assert.match(env.GITHUB_RUN_ID, /^[1-9]\d*$/u);
  assert.match(env.GITHUB_SHA, /^[a-f0-9]{40}$/u);
  for (const name of Object.keys(env)) {
    if (
      /^APP_STORE_CONNECT_|^MACOS_DEVELOPER_ID_PROFILE|^CANARY_(?:APPROVAL_KEY|FEED_|SIGNING_AGE_KEY)/u.test(
        name
      )
    )
      assert.ok(!env[name]);
    if (!signing && /^MACOS_CERTIFICATE_/u.test(name)) assert.ok(!env[name]);
  }
  const parent = realpathSync(env.RUNNER_TEMP);
  assert.match(parent, /^\/[A-Za-z0-9_./-]+$/u);
  assert.equal(lstatSync(parent).uid, process.getuid());
  return join(parent, 'trial');
}

function checkPath(path, folder = false) {
  const stat = lstatSync(path);
  assert.equal(realpathSync(path), path);
  assert.equal(stat.uid, process.getuid());
  assert.equal(stat.mode & 0o022, 0);
  assert.ok(folder ? stat.isDirectory() : stat.isFile() && stat.nlink === 1);
  return stat;
}

function owned(root) {
  const stat = checkPath(root, true);
  assert.equal(stat.mode & 0o077, 0);
  return [process.env.GITHUB_RUN_ID, stat.dev, stat.ino].join('-');
}

function confirm(root) {
  const file = join(root, 'owner');
  checkPath(file);
  assert.ok(readFileSync(file, 'utf8') === owned(root));
}

function run(root, file, args, input) {
  return command(stage, file, args, options(root, input)).stdout;
}

function security(root, ...args) {
  return run(root, '/usr/bin/security', args).toString().trim();
}

function search(root) {
  const lines = security(root, 'list-keychains', '-d', 'user');
  return lines
    ? lines.split('\n').map((line) => {
        const match = /^\s*"(\/[^"\r\n]+)"\s*$/u.exec(line);
        assert.ok(match);
        return match[1];
      })
    : [];
}

function initial(root) {
  const file = join(root, 'search.json');
  checkPath(file);
  const value = JSON.parse(readFileSync(file, 'utf8'));
  assert.ok(value.list.length && value.default);
  return value;
}

function restore(root) {
  const before = initial(root);
  const current = search(root);
  const keep = current.filter(
    (path) => path !== store(root) && path !== temporarySigner(root)
  );
  assert.ok(JSON.stringify(keep) === JSON.stringify(before.list));
  if (current.length !== keep.length)
    security(root, 'list-keychains', '-d', 'user', '-s', ...keep);
  assert.ok(JSON.stringify(search(root)) === JSON.stringify(before.list));
  assert.ok(
    security(root, 'default-keychain', '-d', 'user') === before.default
  );
}

function sources(root) {
  const hash = createHash('sha256');
  for (const file of [
    join(here, 'run.mjs'),
    join(here, 'commands.mjs'),
    join(here, 'Probe.m'),
    join(native, 'Device.h'),
    join(native, 'Material.swift'),
    join(native, 'Store.m'),
    ENTITLEMENTS,
    join(root, 'owner'),
    join(root, 'search.json'),
  ]) {
    checkPath(file);
    hash.update(digest(readFileSync(file)));
  }
  return hash.digest('hex');
}

function plist(version) {
  return JSON.stringify({
    CFBundleExecutable: PRODUCT,
    CFBundleIdentifier: IDENTIFIER,
    CFBundleName: PRODUCT,
    CFBundlePackageType: 'APPL',
    CFBundleShortVersionString: '1.0.' + version,
    CFBundleVersion: String(version),
    LSBackgroundOnly: true,
  });
}

function compiler(root, name, tool, args) {
  stage = `prepare-${name}-${tool}`;
  const result = spawnSync('/usr/bin/xcrun', [tool, ...args], options(root));
  if (!result.error && result.status === 0) return;
  // Only compiler diagnostics, without paths, source lines or the command.
  const diagnostic =
    /\b(?:Probe\.m|Store\.m|Device\.h|Material\.swift):\d+:\d+: (?:fatal )?error: .+/gu;
  for (const line of String(result.stderr).match(diagnostic) ?? [])
    console.error('Compiler:', line.replace(/\/\S+/gu, '<path>').slice(0, 400));
  throw new Error('Fixture compilation failed');
}

function compile(root, name, version) {
  stage = 'prepare-' + name + '-plist';
  const app = bundle(root, name);
  mkdirSync(join(app, 'Contents/MacOS'), { recursive: true, mode: 0o700 });
  const info = join(app, 'Contents/Info.plist');
  write(
    info,
    run(
      root,
      '/usr/bin/plutil',
      ['-convert', 'xml1', '-o', '-', '--', '-'],
      plist(version)
    )
  );
  const object = join(root, name + '.o');
  compiler(root, name, 'clang', [
    '-fobjc-arc',
    '-Wall',
    '-Wno-deprecated-declarations',
    '-DCANARY_SIGNED_TRIAL=1',
    '-DTRIAL_VERSION=' + version,
    '-DTRIAL_ROOT="' + root + '"',
    '-I',
    native,
    '-c',
    join(here, 'Probe.m'),
    '-o',
    object,
  ]);
  compiler(root, name, 'swiftc', [
    '-parse-as-library',
    join(native, 'Material.swift'),
    object,
    '-framework',
    'Security',
    '-framework',
    'Foundation',
    '-o',
    binary(app),
  ]);
  stage = 'prepare-' + name + '-cleanup';
  rmSync(object);
}

function inputs(root) {
  const hashes = { source: sources(root) };
  for (const name of versions) {
    const app = bundle(root, name);
    const contents = join(app, 'Contents');
    const mac = join(contents, 'MacOS');
    const info = join(contents, 'Info.plist');
    for (const path of [app, contents, mac]) checkPath(path, true);
    assert.deepEqual(readdirSync(app), ['Contents']);
    assert.deepEqual(readdirSync(contents).sort(), ['Info.plist', 'MacOS']);
    assert.deepEqual(readdirSync(mac), [PRODUCT]);
    checkPath(info);
    assert.ok(checkPath(binary(app)).mode & 0o100);
    hashes[name] = [info, binary(app)].map((file) =>
      digest(readFileSync(file))
    );
  }
  assert.deepEqual(hashes.B, hashes.other);
  assert.notEqual(hashes.A[1], hashes.B[1]);
  return JSON.stringify(hashes);
}

function expected(root) {
  confirm(root);
  const file = join(root, 'inputs');
  checkPath(file);
  const data = readFileSync(file, 'utf8');
  assert.equal(digest(data), process.env.CANARY_TRIAL_INPUT);
  const manifest = JSON.parse(data);
  assert.equal(manifest.source, sources(root));
  return manifest;
}

export function prepareTrial() {
  const root = gate();
  mkdirSync(root, { mode: 0o700 });
  write(join(root, 'owner'), owned(root));
  assert.ok(!exists(signer(root)));
  assertEntitlementsFile((file) => parse(root, readFileSync(file)));
  const list = search(root);
  assert.ok(
    ![store(root), temporarySigner(root), signer(root)].some((path) =>
      list.includes(path)
    )
  );
  write(
    join(root, 'search.json'),
    JSON.stringify({
      list,
      default: security(root, 'default-keychain', '-d', 'user'),
    })
  );
  restore(root);
  compile(root, 'A', 1);
  compile(root, 'B', 2);
  stage = 'prepare-control';
  const other = bundle(root, 'other');
  mkdirSync(join(other, 'Contents/MacOS'), { recursive: true, mode: 0o700 });
  for (const file of ['Contents/Info.plist', 'Contents/MacOS/' + PRODUCT])
    copyFileSync(join(bundle(root, 'B'), file), join(other, file));
  stage = 'prepare-manifest';
  const manifest = inputs(root);
  write(join(root, 'inputs'), manifest);
  appendFileSync(process.env.GITHUB_OUTPUT, 'input=' + digest(manifest) + '\n');
}

function display(root, app, ...flags) {
  const result = command(
    stage,
    '/usr/bin/codesign',
    ['-d', ...flags, app],
    options(root)
  );
  return (flags.includes('-r-') ? result.stdout : result.stderr).toString();
}

function parse(root, data) {
  return JSON.parse(
    run(
      root,
      '/usr/bin/plutil',
      ['-convert', 'json', '-o', '-', '--', '-'],
      data
    )
  );
}

function inspect(root, name) {
  const app = bundle(root, name);
  const good = name !== 'other';
  const info = readFileSync(join(app, 'Contents/Info.plist'));
  assert.deepEqual(parse(root, info), JSON.parse(plist(name === 'A' ? 1 : 2)));
  run(root, '/usr/bin/codesign', ['--verify', '--strict', '--deep', app]);
  const details = display(root, app, '--verbose=4');
  assert.ok(details.split('\n').includes('Identifier=' + IDENTIFIER));
  assert.match(
    details,
    /^CodeDirectory .*flags=0x[0-9a-f]+\((?:[^)]*,)?runtime(?:,[^)]*)?\)/mu
  );
  const cd = /^CDHash=([a-f0-9]{40})$/mu.exec(details)?.[1];
  assert.ok(cd);
  const requirement = display(root, app, '-r-').match(
    /^(?:# )?designated => .+$/mu
  )?.[0];
  assert.ok(requirement);
  const grants = run(root, '/usr/bin/codesign', [
    '-d',
    '--entitlements',
    '-',
    '--xml',
    app,
  ]);
  assert.deepEqual(
    parse(root, grants),
    parse(root, readFileSync(ENTITLEMENTS))
  );
  const certificates = mkdtempSync(join(root, 'certs-'));
  let leaf;
  try {
    const prefix = join(certificates, 'leaf-');
    display(root, app, '--extract-certificates=' + prefix);
    leaf = digest(readFileSync(prefix + '0'));
  } finally {
    rmSync(certificates, { force: true, recursive: true });
  }
  if (good) {
    assertRequirement(requirement, TEAM, IDENTIFIER);
    assert.match(details, /^Authority=Developer ID Application: /mu);
    assert.match(details, /^Timestamp=/mu);
    assert.ok(details.split('\n').includes('TeamIdentifier=' + TEAM));
    if (process.env.MACOS_SIGNING_IDENTITY)
      assert.ok(
        details
          .split('\n')
          .includes('Authority=' + process.env.MACOS_SIGNING_IDENTITY)
      );
  } else {
    assert.ok(!details.split('\n').includes('TeamIdentifier=' + TEAM));
    assert.doesNotMatch(details, /^Authority=Developer ID Application: /mu);
  }
  return { cd, requirement, leaf };
}

function verifiedVersions(root) {
  assertEntitlementsFile((file) => parse(root, readFileSync(file)));
  const first = inspect(root, 'A');
  const second = inspect(root, 'B');
  assert.equal(first.leaf, second.leaf);
  assert.equal(first.requirement, second.requirement);
  assert.notEqual(first.cd, second.cd);
  return [first, second];
}

export async function signTrial({ signStandaloneApp }) {
  const root = gate(true);
  assert.equal(process.env.APPLE_TEAM_ID, TEAM);
  assert.match(
    process.env.MACOS_SIGNING_IDENTITY,
    /^Developer ID Application: /u
  );
  const manifest = expected(root);
  assert.equal(digest(inputs(root)), process.env.CANARY_TRIAL_INPUT);
  assertEntitlementsFile((file) => parse(root, readFileSync(file)));
  for (const name of ['A', 'B']) {
    const app = bundle(root, name);
    await signStandaloneApp(app, {
      identifier: IDENTIFIER,
      entitlements: ENTITLEMENTS,
    });
    assert.equal(
      digest(readFileSync(join(app, 'Contents/Info.plist'))),
      manifest[name][0]
    );
  }
  verifiedVersions(root);
  expected(root);
}

function makeStore(root, path, password) {
  assert.ok(!exists(path));
  security(root, 'create-keychain', '-p', password, path);
  checkPath(path);
  security(root, 'unlock-keychain', '-p', password, path);
  restore(root);
}

function differentSigner(root, manifest) {
  const app = bundle(root, 'other');
  const path = temporarySigner(root);
  const password = randomBytes(32).toString('hex');
  makeStore(root, path, password);
  const key = join(root, 'temporary.pem');
  const cert = join(root, 'temporary.crt');
  const p12 = join(root, 'temporary.p12');
  const config = join(root, 'temporary.cnf');
  write(
    config,
    [
      '[req]',
      'prompt=no',
      'distinguished_name=subject',
      'x509_extensions=usage',
      '[subject]',
      'CN=Canary Synthetic Trial',
      '[usage]',
      'basicConstraints=critical,CA:FALSE',
      'keyUsage=critical,digitalSignature',
      'extendedKeyUsage=critical,codeSigning',
      '',
    ].join('\n')
  );
  run(root, '/usr/bin/openssl', [
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-sha256',
    '-nodes',
    '-days',
    '1',
    '-config',
    config,
    '-keyout',
    key,
    '-out',
    cert,
  ]);
  run(
    root,
    '/usr/bin/openssl',
    [
      'pkcs12',
      '-export',
      '-inkey',
      key,
      '-in',
      cert,
      '-out',
      p12,
      '-passout',
      'stdin',
    ],
    password + '\n'
  );
  const der = run(root, '/usr/bin/openssl', [
    'x509',
    '-in',
    cert,
    '-outform',
    'DER',
  ]);
  // The SHA-1 handle only selects the identity. Verify the full certificate
  // by SHA-256 after signing. Never install trust for the temporary signer.
  const handle = createHash('sha1').update(der).digest('hex').toUpperCase();
  security(
    root,
    'import',
    p12,
    '-k',
    path,
    '-P',
    password,
    '-T',
    '/usr/bin/codesign'
  );
  security(
    root,
    'set-key-partition-list',
    '-S',
    'apple-tool:,apple:,codesign:',
    '-s',
    '-k',
    password,
    path
  );
  for (const file of [p12, key, cert, config]) rmSync(file);
  assert.deepEqual(
    [join(app, 'Contents/Info.plist'), binary(app)].map((file) =>
      digest(readFileSync(file))
    ),
    manifest.B
  );
  withSigner(
    path,
    initial(root).list,
    {
      set: (list) =>
        security(root, 'list-keychains', '-d', 'user', '-s', ...list),
      search: () => search(root),
      restore: () => restore(root),
    },
    () =>
      run(root, '/usr/bin/codesign', [
        '--force',
        '--options',
        'runtime',
        '--timestamp=none',
        '--keychain',
        path,
        '--sign',
        handle,
        '--entitlements',
        ENTITLEMENTS,
        app,
      ])
  );
  stage = 'inspect-control';
  const other = inspect(root, 'other');
  assert.equal(other.leaf, digest(der));
  return other;
}

function launch(root, name, request, identity) {
  restore(root);
  assert.ok(!exists(signer(root)) && !exists(temporarySigner(root)));
  const app = bundle(root, name);
  const active = bundle(root, 'active');
  assert.ok(!exists(active));
  renameSync(app, active);
  try {
    stage = 'probe-' + name;
    const child = spawnSync(binary(active), [], options(root, request));
    if (child.error || child.status !== 0) {
      const status = child.stderr
        ?.toString()
        .match(/^status (-?\d{1,10})\n$/u)?.[1];
      if (Number.isInteger(child.status))
        console.error('Probe exit', child.status);
      if ([22, 25].includes(child.status) && status)
        console.error('Keychain status', Number(status));
      throw new Error('Probe failed');
    }
    const result = child.stdout;
    assert.equal(result.subarray(0, 20).toString('hex'), identity.cd);
    return result.subarray(20);
  } finally {
    renameSync(active, app);
  }
}

function removeKeychain(root, path) {
  if (!exists(path)) return;
  checkPath(path);
  security(root, 'delete-keychain', path);
  assert.ok(!exists(path));
}

function releaseStores(root) {
  const failures = [];
  for (const action of [
    () => removeKeychain(root, store(root)),
    () => removeKeychain(root, temporarySigner(root)),
    () => restore(root),
    () => assert.ok(!exists(signer(root))),
  ]) {
    try {
      action();
    } catch {
      failures.push(false);
    }
  }
  assert.ok(!failures.length);
}

export function assertSignerAbsent(root) {
  assert.ok(!exists(signer(root)));
  for (const file of [
    'desktop-signing.p12',
    'desktop-notary.p8',
    'desktop-developer-id.provisionprofile',
    'desktop-direct.entitlements',
  ])
    assert.ok(!exists(join(root, '..', file)));
}

export function runTrial() {
  const root = gate();
  confirm(root);
  try {
    const manifest = expected(root);
    assertSignerAbsent(root);
    restore(root);
    const [first, second] = verifiedVersions(root);
    stage = 'temporary-signer';
    const other = differentSigner(root, manifest);
    removeKeychain(root, temporarySigner(root));
    assert.notEqual(other.leaf, first.leaf);
    assert.notEqual(other.requirement, second.requirement);
    assert.equal(new Set([first.cd, second.cd, other.cd]).size, 3);
    console.log(
      'Verified distinct signed builds, matching grants and temporary signer'
    );
    mkdirSync(join(root, 'Library/Keychains'), {
      recursive: true,
      mode: 0o700,
    });
    mkdirSync(join(root, 'active'), { mode: 0o700 });
    stage = 'synthetic-store';
    makeStore(root, store(root), randomBytes(32).toString('hex'));
    const binding = launch(root, 'A', 'E', first);
    assert.equal(binding.length, 64);
    assert.ok(launch(root, 'B', 'R', second).equals(binding));
    console.log('Both synthetic identities survived the signed update');
    const denied = launch(root, 'other', 'R', other).toString('ascii');
    assert.ok(denied === 'denied -25308\n' || denied === 'denied -25293\n');
    console.log('Keychain denied the different signer', denied.trim());
    for (const [name, identity] of [
      ['A', first],
      ['B', second],
    ])
      assert.ok(launch(root, name, 'R', identity).equals(binding));
    assert.deepEqual(verifiedVersions(root), [first, second]);
    expected(root);
    console.log('Both approved builds reread both synthetic identities');
  } finally {
    releaseStores(root);
  }
}

export function cleanTrial() {
  const root = gate();
  if (exists(root)) {
    confirm(root);
    try {
      releaseStores(root);
    } finally {
      confirm(root);
      rmSync(root, { recursive: true, force: true });
    }
  }
  assert.ok(!exists(root));
  assertSignerAbsent(root);
  console.log('Trial files and keychains removed');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    process.umask(0o077);
    assert.equal(process.argv.length, 3);
    switch (process.argv[2]) {
      case 'sign': {
        stage = 'sign';
        gate(true);
        const { withFixtureSigning } =
          await import('../../desktop-deployment/sign-macos.mjs');
        await withFixtureSigning(signTrial);
        break;
      }
      case 'prepare':
        stage = 'prepare';
        prepareTrial();
        break;
      case 'run':
        stage = 'run';
        runTrial();
        break;
      case 'clean':
        stage = 'clean';
        cleanTrial();
        break;
      default:
        throw new Error('Invalid trial stage');
    }
  } catch {
    console.error('Signed Keychain trial failed at', stage);
    process.exitCode = 1;
  }
}
