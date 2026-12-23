const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  checkReadmeProgress,
  README_PROGRESS_END,
  README_PROGRESS_START,
} = require('./tanstack-migration-progress.js');

test('root README migration progress block stays generated from the manifest', () => {
  const rootDir = path.resolve(__dirname, '..');
  const readmePath = path.join(rootDir, 'README.md');
  const readme = fs.readFileSync(readmePath, 'utf8');

  // The README may leave the block out. It must not keep part of one or carry
  // progress figures outside the generated markers.
  if (
    !readme.includes(README_PROGRESS_START) &&
    !readme.includes(README_PROGRESS_END)
  ) {
    assert.doesNotMatch(readme, /migration progress|legacy-next/iu);
    return;
  }

  assert.deepEqual(
    checkReadmeProgress({
      manifestPath: path.join(
        rootDir,
        'apps',
        'tanstack-web',
        'migration',
        'route-manifest.json'
      ),
      readmePath,
    }),
    []
  );
});
