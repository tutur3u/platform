const fs = require('node:fs');
const path = require('node:path');

const PAUSED_APP_DIRECTORIES = new Set(['backend', 'tanstack-web']);
const PAUSED_COMMAND = /^node scripts\/paused-runtimes\.js(?:\s|$)/u;

// True while the root package.json routes `scriptName` to this guard. Checks
// scoped to a paused command resume once resumption restores the command.
function isPausedRootCommand(
  scriptName,
  { rootDir = path.resolve(__dirname, '..'), fsImpl = fs } = {}
) {
  const manifestPath = path.join(rootDir, 'package.json');
  if (!fsImpl.existsSync(manifestPath)) return false;
  const { scripts = {} } = JSON.parse(
    fsImpl.readFileSync(manifestPath, 'utf8')
  );
  return PAUSED_COMMAND.test(scripts[scriptName] ?? '');
}

// Policy tests may inspect the pause; implementation suites stay out of defaults.
function isPausedImplementationTest(file) {
  const normalized = file.replaceAll('\\', '/');
  if (
    /^scripts\/ci\/(?:rust-verification-workflow|e2e-image-bundle[^/]*|e2e-runtime-[^/]*)\.test\.js$/.test(
      normalized
    )
  )
    return true;
  if (normalized.startsWith('scripts/ci/')) return false;
  if (
    normalized.startsWith('scripts/docker-web/') ||
    normalized.startsWith('scripts/watch-blue-green/')
  )
    return true;
  return /(?:^|\/)(?:docker[^/]*|check-docker[^/]*|buildkit[^/]*|check-backend[^/]*|check-tanstack[^/]*|rust-cache[^/]*|tanstack[^/]*|generate-tanstack[^/]*|run-tanstack[^/]*|run-web-e2e-docker[^/]*|watch-blue-green[^/]*|web-crons[^/]*|watch-web-crons[^/]*|benchmark-web-setups[^/]*|cron-runner[^/]*|calendar-cron-target[^/]*|check-cloudflare-workers[^/]*|smoke-cloudflare-workers[^/]*)\.test\.[cm]?js$/.test(
    normalized
  );
}

// The paused TanStack cutover tooling suites, a subset of the paused
// implementation tests. check:changed skips them like the default script-test
// discovery. The other paused suites, such as check-docker*, stay selectable
// when their sources change.
const TANSTACK_TOOLING_TEST =
  /(?:^|\/)(?:check-tanstack|generate-tanstack|run-tanstack|tanstack)[^/]*\.test\.[cm]?js$/;

function isPausedTanstackToolingTest(file) {
  const normalized = file.replaceAll('\\', '/');
  return (
    isPausedImplementationTest(normalized) &&
    TANSTACK_TOOLING_TEST.test(normalized)
  );
}

function main(argv = process.argv.slice(2)) {
  const target = argv[0] ?? 'runtime';
  console.error(
    `${target} is paused and not in use. This command is disabled until an explicit resumption. Use the maintained Next.js apps and local docs CLI. See apps/docs/build/devops/active-runtime.mdx.`
  );
  process.exitCode = 1;
}

module.exports = {
  PAUSED_APP_DIRECTORIES,
  isPausedImplementationTest,
  isPausedRootCommand,
  isPausedTanstackToolingTest,
  main,
};
if (require.main === module) main();
