// Materialize only the pinned application source. No dependency install,
// compiler, platform tool, signer or network access is needed in this step.
import { resolve } from 'node:path';
import { assertSource } from '../../desktop-stable/source-pin.mjs';
import { RELEASE } from '../../desktop-stable/contract.mjs';
import { copySource, makeStable } from '../../desktop-stable/make.mjs';
import { applyFixes } from '../../desktop-stable/fixes.mjs';

const [checkout, output, source] = process.argv.slice(2);
assertSource(checkout, source);
const folder = copySource(resolve(checkout), resolve(output));
await applyFixes(folder);
await makeStable({ folder, source, version: RELEASE.version });
