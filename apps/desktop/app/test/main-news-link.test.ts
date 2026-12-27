import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { PROTOCOL_SCHEME } from '../src/main/config.ts';
import { startWithPages } from './news-help.ts';

test('whoever follows a link sees that page, and what is new another time', async (t) => {
  process.argv.push(`${PROTOCOL_SCHEME}://open/personal/tasks`);
  const { places, noted } = await startWithPages(t, (folder) =>
    writeFileSync(join(folder, 'started'), '')
  );
  await sleep(200);
  assert.deepEqual(places(), []);
  assert.equal(noted(), null);
});
