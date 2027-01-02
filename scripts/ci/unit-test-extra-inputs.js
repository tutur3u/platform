// Files outside a workspace and its dependencies that its unit tests read, as
// their records show. They count in the digest. A test that reads another one
// gets no stored result until the file is listed here.
const path = require('node:path').posix;

const configs = (...dirs) =>
  dirs.flatMap((dir) => [dir + '/package.json', dir + '/tsconfig.json']);
const messages = (...apps) =>
  apps.flatMap((app) => [
    `apps/${app}/messages/en.json`,
    `apps/${app}/messages/vi.json`,
  ]);
const inFolder = (dir, ...names) => names.map((name) => dir + '/' + name);

// Vite reads these for the path aliases of the root configuration.
const aliases = configs(
  'apps/calendar',
  'apps/finance',
  'apps/meet',
  'apps/nova',
  'apps/rewise',
  'apps/shortener',
  'apps/tasks',
  'apps/web',
  'packages/games',
  'packages/transactional',
  'packages/trigger'
);
const schedulers = [
  'calendar-event-scope.ts',
  'habit-scheduler.ts',
  'task-scheduler.ts',
  'unified-scheduler.ts',
];

const extraInputs = {
  'apps/contacts': [
    ...aliases,
    ...configs('apps/easy-learning-center-react-native'),
    'apps/easy-learning-center-react-native/src/l10n/strings.ts',
  ],
  'apps/finance': [
    ...aliases,
    'scripts/ci/fixtures/workspace-membership-projection.mjs',
    'scripts/start-bridge-codemod/runtime-outcome.mjs',
    'scripts/tanstack-file-utils.js',
    'scripts/tanstack-migration-manifest.js',
    'scripts/tanstack-migration-progress.js',
    'scripts/tanstack-route-overrides.js',
  ],
  'apps/inventory': aliases,
  'apps/mobile-react-native': [
    'apps/desktop/app/src/shared/apps/logos.ts',
    'packages/ui/package.json',
    'packages/ui/src/sorbet-tokens.json',
    'packages/utils/src/task-finished-lists.ts',
  ],
  'apps/tasks': [
    ...aliases,
    ...messages(
      'admin',
      'calendar',
      'cms',
      'contacts',
      'drive',
      'forms',
      'web'
    ),
    ...inFolder('apps/calendar/src/lib/calendar', ...schedulers),
    ...inFolder('apps/web/src/lib/calendar', ...schedulers),
    ...inFolder(
      'apps/calendar/public',
      'icon-512x512.png',
      'media/google-calendar-icon.png',
      'media/logos/google.svg',
      'media/logos/microsoft.svg',
      'media/sounds/alarm.mp3'
    ),
    'config/feature-flag-catalog.json',
    'scripts/app-directories.json',
  ],
};

// Names that a module lookup tries in every folder on its way.
const lookups = ['package.json', 'tsconfig.json', 'node_modules'];

// The declared files of a workspace, the folders above them, and in each folder
// the names that a lookup of these files may try.
function extraOf(dir) {
  const files = new Set(extraInputs[dir] ?? []);
  const stems = new Map();
  for (const file of files) {
    const { dir: parent, name } = path.parse(file);
    for (let up = parent; up !== '.'; up = path.dirname(up))
      if (!stems.has(up)) stems.set(up, new Set());
    stems.get(parent).add(name);
  }
  const tried = (folder, name) =>
    stems.has(folder) &&
    (lookups.includes(name) ||
      [...stems.get(folder)].some(
        (stem) => name === stem || name.startsWith(stem + '.')
      ));
  return { files, folders: new Set(stems.keys()), tried };
}

module.exports = { extraInputs, extraOf };
