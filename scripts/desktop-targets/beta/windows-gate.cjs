// The supervising PowerShell process assigns this process to its own job
// before allowing the Node test runner or any of its children to start.
const { spawnSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
if (readFileSync(0, 'utf8').trim() !== 'run') process.exit(1);
const child = spawnSync(
  process.execPath,
  [
    '--test',
    '--test-reporter=tap',
    '--test-concurrency=1',
    '--test-name-pattern=^real engine:',
    process.argv[2],
  ],
  { stdio: ['ignore', 'inherit', 'inherit'] }
);
process.exitCode = child.status ?? 1;
