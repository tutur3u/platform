import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { prepareRealTests } from '../../beta/real-engine.mjs';
import { reportEngine } from './report-engine.mjs';

const app = process.cwd();
const program = join(app, 'engine/lumen');
assert(statSync(program).isFile());
const copy = prepareRealTests(app);
try {
  const files = [
    'ai-models-real',
    'chat-real',
    'chat-search-real',
    'native-chat-real',
    'lumen-engine',
  ];
  const run = spawnSync(
    process.execPath,
    [
      '--test',
      '--test-reporter=tap',
      '--test-concurrency=1',
      '--test-name-pattern=^real engine:',
      ...files.map((name) => join(copy, name + '.test.ts')),
    ],
    {
      cwd: app,
      env: { ...process.env, LUMEN_ENGINE: program },
      encoding: 'utf8',
      timeout: 1200000,
    }
  );
  reportEngine(run);
} finally {
  rmSync(copy, { recursive: true, force: true });
}
