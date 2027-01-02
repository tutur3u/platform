// Materialize only the pinned application source. No dependency install,
// compiler, platform tool, signer or network access is needed in this step.
import { resolve } from 'node:path';
import {
  copySource,
  makeStable,
  RELEASE_INPUTS,
} from '../../desktop-stable/make.mjs';
import { checkedVersion } from '../source.mjs';

const [checkout, output, source] = process.argv.slice(2);
const version = checkedVersion(checkout, source);
const folder = copySource(resolve(checkout), resolve(output));
await makeStable({ folder, source, version, inputs: RELEASE_INPUTS });
