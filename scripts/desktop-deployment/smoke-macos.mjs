import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import {
  appendFile,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readlink,
  realpath,
} from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DESKTOP_PLATFORMS } from './platforms.mjs';
import { verifyPublication } from './verify-publication.mjs';

const team = '8H6TTBD6T8';
const bundle = 'com.tuturuuu.app.mobile';
const developerID = `anchor apple generic and certificate leaf[subject.OU] = "${team}" and certificate leaf[field.1.2.840.113635.100.6.1.13] exists`;
const workflow =
  'tutur3u/platform/.github/workflows/desktop-beta.yaml@refs/heads/main';

function requireCheck(condition) {
  if (!condition) throw new Error('macOS smoke check failed');
}

// Hash relative names, modes, link targets and file contents, never following
// an external link or including timestamps that can change during installation.
async function treeHash(root) {
  const hash = createHash('sha256');
  const base = await realpath(root);
  async function visit(name) {
    const file = join(root, name);
    const info = await lstat(file);
    hash.update(
      JSON.stringify([name, info.mode, info.isFile() ? info.size : null])
    );
    if (info.isDirectory()) {
      for (const child of (await readdir(file)).sort()) {
        await visit(join(name, child));
      }
    } else if (info.isSymbolicLink()) {
      const link = await readlink(file);
      requireCheck(
        !isAbsolute(link) && (await realpath(file)).startsWith(base + '/')
      );
      hash.update(JSON.stringify(link));
    } else {
      requireCheck(info.isFile());
      for await (const chunk of createReadStream(file)) hash.update(chunk);
    }
  }
  requireCheck((await lstat(root)).isDirectory());
  await visit('');
  return hash.digest('hex');
}

export async function smokeMacos({ env, platform, getuid, geteuid }, run) {
  const uid = getuid?.();
  requireCheck(
    platform === 'darwin' &&
      Number.isSafeInteger(uid) &&
      uid > 0 &&
      uid === geteuid?.() &&
      /^[1-9]\d*$/u.test(env.STAGED_RELEASE_ID) &&
      /^[a-f0-9]{64}$/u.test(env.STAGED_SHA256) &&
      /^[1-9]\d*$/u.test(env.BUILD_ATTEMPT) &&
      /^[1-9]\d*$/u.test(env.GITHUB_RUN_ATTEMPT) &&
      Number(env.BUILD_ATTEMPT) <= Number(env.GITHUB_RUN_ATTEMPT) &&
      env.GITHUB_ACTIONS === 'true' &&
      env.RUNNER_ENVIRONMENT === 'github-hosted' &&
      env.GITHUB_WORKFLOW_REF === workflow &&
      env.GITHUB_JOB === 'macos-smoke' &&
      env.GITHUB_EVENT_NAME === 'workflow_dispatch' &&
      isAbsolute(env.RUNNER_TEMP) &&
      isAbsolute(env.HOME) &&
      /^\d+\.\d+\.\d+$/u.test(env.DESKTOP_VERSION) &&
      /^[1-9]\d{0,9}$/u.test(env.DESKTOP_BUILD)
  );
  requireCheck((await lstat(env.HOME)).isDirectory());
  const directory = join(env.RUNNER_TEMP, 'desktop-artifacts');
  const image = join(directory, DESKTOP_PLATFORMS.macos.name);
  const receipt = async () => {
    const [asset] = await verifyPublication(
      directory,
      env.GITHUB_SHA,
      env.GITHUB_RUN_ID,
      'macos'
    );
    return asset.sha256;
  };
  const sha256 = await receipt();
  requireCheck(sha256 === env.STAGED_SHA256);
  const original = await treeHash(directory);
  const signature = (file) =>
    run('/usr/bin/codesign', [
      '--verify',
      '--strict',
      '--all-architectures',
      '-R',
      `=${developerID}`,
      file,
    ]);
  const inspect = async (app) => {
    requireCheck((await lstat(app)).isDirectory());
    signature(app);
    run('/usr/bin/codesign', [
      '--verify',
      '--deep',
      '--strict',
      '--all-architectures',
      app,
    ]);
    const info = join(app, 'Contents/Info.plist');
    for (const [key, expected] of Object.entries({
      CFBundleIdentifier: bundle,
      CFBundleExecutable: 'Tuturuuu',
      CFBundleShortVersionString: env.DESKTOP_VERSION,
      CFBundleVersion: env.DESKTOP_BUILD,
    })) {
      requireCheck(
        run('/usr/bin/plutil', ['-extract', key, 'raw', info]).trim() ===
          expected
      );
    }
    run('/usr/bin/lipo', [
      join(app, 'Contents/MacOS/Tuturuuu'),
      '-verify_arch',
      'arm64',
      'x86_64',
    ]);
    const profile = await lstat(
      join(app, 'Contents/embedded.provisionprofile')
    );
    requireCheck(profile.isFile() && profile.size > 0);
    const policy = join(import.meta.dirname, 'developer-id-entitlements.py');
    for (const arch of ['arm64', 'x86_64']) {
      const xml = run('/usr/bin/codesign', [
        '-d',
        '--arch',
        arch,
        '--entitlements',
        '-',
        '--xml',
        app,
      ]);
      run('/usr/bin/python3', ['-ISB', policy, 'verify', team], xml);
    }
  };

  signature(image);
  run('/usr/bin/xcrun', ['stapler', 'validate', image]);
  run('/usr/sbin/spctl', [
    '--assess',
    '--type',
    'open',
    '--context',
    'context:primary-signature',
    image,
  ]);
  run('/usr/bin/hdiutil', ['verify', image]);
  const mount = await mkdtemp(join(env.RUNNER_TEMP, 'macos-smoke-'));
  const installed = join(env.HOME, 'Applications/Tuturuuu.app');
  let digest;
  run('/usr/bin/hdiutil', [
    'attach',
    '-readonly',
    '-nobrowse',
    '-noautoopen',
    '-private',
    '-mountpoint',
    mount,
    image,
  ]);
  try {
    const source = join(mount, 'Tuturuuu.app');
    await inspect(source);
    digest = await treeHash(source);
    const applications = join(env.HOME, 'Applications');
    await mkdir(applications, { recursive: true });
    requireCheck((await lstat(applications)).isDirectory());
    // Reserve an empty destination. Never merge into a prior installation.
    await mkdir(installed);
    run('/usr/bin/ditto', ['--rsrc', '--extattr', '--qtn', source, installed]);
  } finally {
    run('/usr/bin/hdiutil', ['detach', mount]);
  }
  requireCheck((await treeHash(installed)) === digest);
  await inspect(installed);
  run('/usr/sbin/spctl', ['--assess', '--type', 'execute', installed]);
  run('/usr/bin/xcrun', [
    'swift',
    join(import.meta.dirname, 'smoke-macos.swift'),
    installed,
  ]);
  requireCheck((await treeHash(installed)) === digest);
  requireCheck(
    (await treeHash(directory)) === original && (await receipt()) === sha256
  );
  return sha256;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const {
      HOME,
      RUNNER_TEMP,
      GITHUB_JOB,
      RUNNER_ENVIRONMENT,
      GITHUB_WORKFLOW_REF,
      GITHUB_ACTIONS,
      GITHUB_EVENT_NAME,
    } = process.env;
    const sha256 = await smokeMacos(process, (file, args, input) =>
      execFileSync(file, args, {
        input,
        encoding: 'utf8',
        stdio: 'pipe',
        timeout: 180000,
        env: {
          HOME,
          TMPDIR: RUNNER_TEMP,
          PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
          GITHUB_JOB,
          RUNNER_ENVIRONMENT,
          GITHUB_WORKFLOW_REF,
          GITHUB_ACTIONS,
          GITHUB_EVENT_NAME,
        },
      })
    );
    await appendFile(process.env.GITHUB_OUTPUT, `sha256=${sha256}\n`);
    const e = process.env;
    console.log(
      `Verified two installed macOS launches for ${e.GITHUB_SHA} run ${e.GITHUB_RUN_ID} build attempt ${e.BUILD_ATTEMPT} smoke attempt ${e.GITHUB_RUN_ATTEMPT} staged release ${e.STAGED_RELEASE_ID} version ${e.DESKTOP_VERSION}+${e.DESKTOP_BUILD} SHA-256 ${sha256}`
    );
  } catch {
    console.error('Installed macOS smoke failed. Publication blocked.');
    process.exitCode = 1;
  }
}
