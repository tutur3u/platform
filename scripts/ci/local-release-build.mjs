import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { releaseTarget } from './local-release-targets.mjs';

const [targetName, sha] = process.argv.slice(2);
const target = releaseTarget(targetName);
const { workspace, family } = target;
const appDirectory = join(process.cwd(), 'apps', workspace);
const commit = execFileSync('git', ['rev-parse', 'HEAD'], {
  encoding: 'utf8',
}).trim();
if (!/^[a-f0-9]{40}$/u.test(sha ?? '') || commit !== sha)
  throw new Error('Build checkout does not match the approved source');

const environment = {
  ...Object.fromEntries(
    ['PATH', 'HOME', 'TMPDIR', 'LANG'].map((key) => [key, process.env[key]])
  ),
  CI: 'true',
  CF_SEND_TELEMETRY: 'false',
  NEXT_TELEMETRY_DISABLED: '1',
  PLATFORM_BUILD_ENVIRONMENT: 'production',
  PLATFORM_BUILD_COMMIT_HASH: sha,
  PLATFORM_BUILD_REF_NAME: target.wave1 ? 'production' : 'main',
  NEXT_PUBLIC_APP_URL: `https://${workspace}.tuturuuu.com`,
  NEXT_PUBLIC_WEB_APP_URL: 'https://tuturuuu.com',
  NEXT_PUBLIC_SUPABASE_URL: 'https://local-release.supabase.invalid',
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_local_release_fixture',
  [`VITE_${workspace.toUpperCase().replaceAll('-', '_')}_NATIVE_PROFILE`]:
    'production',
};
const run = (program, args, cwd = process.cwd()) => {
  const result = spawnSync(program, args, {
    cwd,
    env: environment,
    stdio: 'inherit',
    timeout: 30 * 60 * 1000,
  });
  if (result.status !== 0) throw new Error(`Local build failed in ${program}`);
};
run('bun', ['install', '--frozen-lockfile', '--ignore-scripts']);
run('bun', ['run', '--silent', 'scripts/ci/generate-build-metadata.ts']);
if (family) {
  // This qualification has no production inputs. Protected CI rebuilds and
  // attests the artifact with the production public configuration.
  environment.NEXT_PUBLIC_APP_URL = 'https://tuturuuu.com';
  writeFileSync(
    join(appDirectory, '.opennext-disposable-checkout'),
    'disposable checkout for an OpenNext family build\n'
  );
  run('bash', ['apps/web/cloudflare/vinext/build-family.sh', family]);
  run('node', [
    'scripts/ci/web-vinext-seal.mjs',
    'seal',
    '--app',
    'apps/web',
    '--family',
    family,
    '--sha',
    sha,
    '--out',
    join(process.cwd(), '.local-release-seal', family),
  ]);
} else {
  let buildScript = 'build:cloudflare';
  if (
    target.nativeControl ||
    (target.wave1 && ['calendar', 'mail', 'apps'].includes(workspace))
  )
    buildScript = 'build';
  if (target.wave1) {
    environment.CALENDAR_DEPLOYMENT_PROFILE = 'production';
    environment.MAIL_DEPLOYMENT_PROFILE = 'production';
    environment[`NEXT_PUBLIC_${workspace.toUpperCase()}_APP_URL`] =
      environment.NEXT_PUBLIC_APP_URL;
  }
  const manifest = JSON.parse(
    readFileSync(join(appDirectory, 'package.json'), 'utf8')
  );
  run('bun', [
    'turbo:local',
    'run',
    'build',
    `--filter=${manifest.name}^...`,
    '--concurrency=2',
  ]);
  run('bun', ['run', buildScript], appDirectory);
  if (workspace === 'meet')
    run('bun', ['run', 'build'], join(process.cwd(), 'apps', 'meet-realtime'));
}
