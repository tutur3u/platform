// Usage: engine-record.mjs APP SHA256. The record of the engine that the list of
// licences reads.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { engine } from '../../source.mjs';

const [app, sha256] = process.argv.slice(2);
writeFileSync(
  join(app, 'packaging/engine.json'),
  `${JSON.stringify({ version: '0.0.0', name: engine.name, commit: engine.commit, sha256: { 'lumen-windows-x64.exe': sha256 } }, null, 2)}\n`
);
