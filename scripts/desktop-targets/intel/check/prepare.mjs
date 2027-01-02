// Makes Stable's app from Stable's commit and turns off what an Intel Mac must
// not do. Usage: prepare.mjs CHECKOUT NEW_FOLDER ENGINE_PROGRAM
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  changeOnce,
  copySource,
  makeStable,
  RELEASE_INPUTS,
} from '../../../desktop-stable/make.mjs';
import { checkedVersion, engine, source } from '../../source.mjs';
import { INTEL_CHANGES } from './changes.mjs';

const [checkout, output, program] = process.argv.slice(2);
const version = checkedVersion(checkout, source);
const folder = copySource(resolve(checkout), resolve(output));
await makeStable({ folder, source, version, inputs: RELEASE_INPUTS });
const app = join(folder, 'apps/desktop/app');
for (const [file, changes] of Object.entries(INTEL_CHANGES)) {
  const path = join(app, file);
  let text = readFileSync(path, 'utf8');
  for (const change of changes) text = changeOnce(text, change, file);
  writeFileSync(path, text);
}
const sha256 = createHash('sha256').update(readFileSync(program)).digest('hex');
writeFileSync(
  join(app, 'packaging/engine.json'),
  `${JSON.stringify({ version: '0.0.0', name: engine.name, commit: engine.commit, sha256: { 'lumen-darwin-x64': sha256 } }, null, 2)}\n`
);
console.log(`Made the source of Tuturuuu ${version} for Intel Macs`);
