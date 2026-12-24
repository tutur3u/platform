// Usage: fetch-engine.mjs RELEASED_NAME NEW_FILE
// Takes Lumen's engine from its public release, if it is the pinned one.
import { writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { assertEngineBytes, engineAddress } from './engine.mjs';

const [name, output] = process.argv.slice(2);
if (!output) throw new Error('A released name and a new file are required');
const address = engineAddress(name);

async function load() {
  const answer = await fetch(address, { signal: AbortSignal.timeout(300_000) });
  if (!answer.ok) throw new Error(`The engine is not there: ${answer.status}`);
  return Buffer.from(await answer.arrayBuffer());
}

let bytes;
for (let attempt = 1; !bytes; attempt += 1)
  try {
    bytes = await load();
  } catch (error) {
    if (attempt === 4) throw error;
    await sleep(5000);
  }
assertEngineBytes(bytes, name);
await writeFile(output, bytes, { flag: 'wx', mode: 0o755 });
