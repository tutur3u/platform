// Which changes may ship without a new approval, and which files outside the
// app folder stop the timer.
import { APP, approvalFile, PLATFORMS } from './facts.mjs';

/** Folders of screens and their texts. Everything else in the app stops. */
const CODE_FOLDERS = [
  'src/features/',
  'src/ui/',
  'src/l10n/',
  'src/logic/',
  'src/preview/',
];
/**
 * Parts of those folders that stop. Each matches the file, the folder and every
 * platform variant, because Metro prefers `app.ios.tsx` over `app.tsx`.
 */
const NOT_HARMLESS = [
  // Connected screens that save or delete.
  /^src\/features\/(?:boards|tasks|habits)(?:[./]|$)/iu,
  // Chooses the due dates of tasks and the days of habits.
  /^src\/features\/calendar\/CalendarMonthStrip(?:[./]|$)/iu,
  /^src\/features\/workspace(?:[./]|$)/iu,
  /^src\/features\/notifications\/notificationRouting(?:[./]|$)/iu,
  // Makes an address out of a bare host name.
  /^src\/features\/documents\/documentEditHelpers(?:[./]|$)/iu,
  /^src\/ui\/app(?:[./]|$)/iu,
  /^src\/logic\/(?:auth|habits|workspace|shared)(?:[./]|$)/iu,
  /(?:^|\/)__mocks__\//iu,
];
const IMAGE = /^assets\/.+\.(?:png|jpe?g|gif|webp)$/u;
const PLAIN = /^[\w@.+-]+(?:\/[\w@.+-]+)*$/u;

/** `code`, `image`, `text` or null for a file that needs an approval. */
export function harmlessKind(path) {
  if (!path.startsWith(APP) || !PLAIN.test(path)) return null;
  const file = path.slice(APP.length);
  if (file === 'README.md') return 'text';
  if (IMAGE.test(file)) return 'image';
  if (
    CODE_FOLDERS.some((folder) => file.startsWith(folder)) &&
    !NOT_HARMLESS.some((pattern) => pattern.test(file)) &&
    /\.tsx?$/u.test(file) &&
    !/\.d\.ts$/u.test(file)
  )
    return 'code';
  return null;
}

/**
 * Shared logic needs an approval when it changes. A harmless file may load it
 * when its text and everything it loads are harmless too.
 */
export function isSharedLogic(path) {
  return (
    path.startsWith(`${APP}src/logic/shared/`) &&
    PLAIN.test(path) &&
    /\.(?:ts|json)$/u.test(path) &&
    !/\.d\.ts$/u.test(path)
  );
}

/** A test beside a screen. It runs in CI and is no part of the app. */
export function isTestFile(path) {
  return /(?:^|\/)__tests__\/|\.test\.tsx?$/u.test(path);
}

/** Root files that no build, check or upload of the app reads. */
const ROOT_IGNORED = new Set([
  '.codecov.yml',
  '.coderabbit.yaml',
  '.dockerignore',
  '.editorconfig',
  '.gitignore',
  '.gitleaksignore',
  '.imgbotconfig',
  '.lychee.toml',
  '.release-please-manifest.json',
  'LICENSE',
  'conductor',
  'docker-bake.web.prod.hcl',
  'docker-compose',
  'docker-compose.docs.yml',
  'docker-compose.tanstack-dual.yml',
  'docker-compose.web.prod.yml',
  'docker-compose.web.yml',
  'e2e.config.ts',
  'platform-version.txt',
  'portless.json',
  'qodana.yaml',
  'release-please-config.json',
  'renovate.json',
  'skills-lock.json',
  'skills.sh.json',
]);

/** Folders that stop with every file in them. */
export const OUTSIDE_FOLDERS = [
  '.github/actions/pr-runner-hygiene/',
  '.github/actions/select-xcode-ios-sdk/',
  '.github/actions/setup-bun-with-retry/',
  '.github/actions/setup-mobile-react-native/',
  '.github/actions/setup-turbo-fallback-cache/',
  'packages/habits-core/',
  'patches/',
  'scripts/mobile-deployment/rn-timer/',
];

/**
 * Single files that stop. `outside.test.js` finds every file the build and the
 * upload use and requires it here.
 */
export const OUTSIDE_FILES = new Set([
  '.github/workflows/ci-check.yml',
  '.github/workflows/mobile-rn-internal-delivery.yaml',
  '.github/workflows/mobile-rn-internal-hold.yaml',
  '.github/workflows/mobile-rn-internal-timer.yaml',
  'apps/mobile/assets/release_history.json',
  'apps/mobile/pubspec.yaml',
  // The colours of the app, shared with the web.
  'packages/ui/src/sorbet-tokens.json',
  'packages/utils/src/task-finished-lists.ts',
  'packages/utils/src/email/reviewer-domain.mjs',
  'packages/utils/src/release-note-policy-core.cjs',
  'packages/utils/src/release-note-policy.json',
  'scripts/app-version/allocate.mjs',
  'scripts/app-version/ledger.mjs',
  'scripts/app-version/react-native-ledger.test.mjs',
  'scripts/check-mobile.js',
  'scripts/ci/check-workflow-config.ts',
  'scripts/ci/github-deployment-markers.ts',
  'scripts/ci/independent-release-ci.mjs',
  'scripts/ci/lockfile-workspace-delta.ts',
  'scripts/ci/mail-calendar-tasks-affected.ts',
  'scripts/ci/main-supersession.json',
  'scripts/ci/main-supersession.mjs',
  'scripts/ci/mastermind-production-target.ts',
  'scripts/ci/mobile-build-selection.ts',
  'scripts/ci/mobile-internal.test.js',
  'scripts/ci/mobile-rn-artifacts.mjs',
  'scripts/ci/mobile-rn-artifacts.test.mjs',
  'scripts/ci/mobile-rn-internal-workflows.test.js',
  'scripts/ci/mobile-rn-provider-sign-in.test.js',
  'scripts/ci/mobile-rn-store-scripts.test.js',
  'scripts/ci/mobile-rn-store-workflow.test.js',
  'scripts/ci/normalize-release-notes.js',
  'scripts/ci/overflow-notes-ci.js',
  'scripts/ci/production-test-only-paths.ts',
  'scripts/ci/queue-test-proof.mjs',
  'scripts/ci/release-note-policy.js',
  'scripts/ci/release-only-changes.js',
  'scripts/ci/release-relevant-ci.mjs',
  'scripts/ci/resolve-changed-files-core.ts',
  'scripts/ci/resolve-changed-files.ts',
  'scripts/ci/run-with-backoff.sh',
  'scripts/ci/setup-bun-with-backoff.sh',
  'scripts/ci/tasks-production-inputs.ts',
  'scripts/ci/ttr-task-alert.mjs',
  'scripts/ci/turbo-snapshot-archive.js',
  'scripts/ci/turbo-snapshot-store.js',
  'scripts/ci/turbo-snapshot-strict.js',
  'scripts/ci/turbo-snapshot-task.js',
  'scripts/ci/turbo-snapshot-transfer.js',
  'scripts/ci/turbo-snapshot.js',
  'scripts/ci/vitest-release-inputs.mjs',
  'scripts/ci/workflow-config-core.ts',
  'scripts/ci/workflow-release-admission.mjs',
  'scripts/ci/workspace-dependency-closure.ts',
  'scripts/mobile-deployment/build-test-notes.mjs',
  'scripts/mobile-deployment/bundle-response.mjs',
  'scripts/mobile-deployment/fetch-apple-bundle.sh',
  'scripts/mobile-deployment/hydrate-bundle.mjs',
  'scripts/mobile-deployment/play-beta.mjs',
  'scripts/mobile-deployment/react-native-internal.mjs',
  'scripts/mobile-deployment/react-native-internal.test.mjs',
  'scripts/mobile-deployment/react-native-receipt.mjs',
  'scripts/mobile-deployment/react-native-store.mjs',
  'scripts/mobile-deployment/react-native-store.test.mjs',
  'scripts/mobile-deployment/review-queue-decision.mjs',
  'scripts/mobile-deployment/store-api-diagnostic.mjs',
  'scripts/mobile-deployment/testflight-groups.mjs',
  'scripts/mobile-deployment/verify-profile.swift',
  'scripts/mobile-deployment/verify-store.mjs',
  'scripts/mobile-deployment/with-apple-bundle.mjs',
  'scripts/mobile-request-check/stand-in.mjs',
  'scripts/safe-fs.js',
]);

const APPROVALS = new Set(PLATFORMS.map(approvalFile));

/** `stop`, `lockfile`, `approval` or null for a file outside the app folder. */
export function outsideKind(path) {
  if (APPROVALS.has(path)) return 'approval';
  // The lockfile also changes for other apps; its packages are compared.
  if (path === 'bun.lock') return 'lockfile';
  if (OUTSIDE_FILES.has(path)) return 'stop';
  if (OUTSIDE_FOLDERS.some((folder) => path.startsWith(folder))) return 'stop';
  // A new file at the root can change every tool, so unknown ones stop.
  if (!path.includes('/') && !path.endsWith('.md') && !ROOT_IGNORED.has(path))
    return 'stop';
  return null;
}
