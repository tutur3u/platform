// Which tracked files each Meet inventory guard reads. The guards and the
// check:changed planner share these rules, so a path the planner skips can
// never change a guard's result.

const SOURCE = /\.(?:[cm]?[jt]sx?|sql)$/;
const NOT_PRODUCT_SOURCE =
  /(?:\.test\.|\.spec\.|\.d\.ts$|\/__tests__\/|\/__fixtures__\/)/;

function scope({ roots, skipDirectories, includes }) {
  return {
    roots,
    skipDirectories,
    includes,
    // A path the guard reads when it is tracked: under a root, outside every
    // skipped directory and accepted by the guard's own file rule.
    scans: (file) =>
      roots.some((root) => file.startsWith(`${root}/`)) &&
      !file.split('/').some((segment) => skipDirectories.includes(segment)) &&
      includes(file),
  };
}

// Generated database types declare every table and routine but read nothing.
// The migrations that create audit readers and the app code that calls them
// stay in the inventory, so the types file is excluded by exact path.
const GENERATED_TYPES = ['packages/types/src/supabase.ts'];

// Tests and type declarations cannot serve product history. SQL migrations
// are all included.
const ERASE_INVENTORY = scope({
  roots: ['apps/web', 'packages', 'apps/database/supabase/migrations'],
  skipDirectories: ['node_modules', '.next', '.git', 'dist', 'coverage'],
  includes: (file) =>
    SOURCE.test(file) &&
    !NOT_PRODUCT_SOURCE.test(file) &&
    !GENERATED_TYPES.includes(file),
});

const TRANSCRIPT_READERS = scope({
  roots: ['apps', 'packages', 'scripts'],
  skipDirectories: [
    'node_modules',
    '.git',
    '.next',
    '.turbo',
    'dist',
    'coverage',
    'tmp',
  ],
  includes: (file) =>
    SOURCE.test(file) &&
    !NOT_PRODUCT_SOURCE.test(file) &&
    !/\/supabase\/tests\//.test(file) &&
    !GENERATED_TYPES.includes(file),
});

module.exports = { ERASE_INVENTORY, GENERATED_TYPES, TRANSCRIPT_READERS };
