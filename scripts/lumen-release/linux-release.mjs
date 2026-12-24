import { execFileSync } from 'node:child_process';
import { testDesktop } from './desktop-tests.mjs';
import { makeReceipt } from './own-build.mjs';
import { collect } from './own-mac.mjs';
import { checkRuntimes, placeRuntimes } from './runtimes.mjs';
import { acceptStandalone, reportStandalone } from './standalone.mjs';
import { checkStart, headOfMain, requestRelease } from './start.mjs';
import { testMac, testPart } from './suite.mjs';

// The commands of a release that is built on Linux. This file always carries
// out one of them or fails; the other files only hold the functions.
const { env } = process;
const commands = {
  // On our own Mac: build and test one commit, then start its release.
  receipt: [1, (file) => makeReceipt(file)],
  release: [1, (file) => requestRelease(file, headOfMain())],
  // Once our own Mac has signed: put the files of the release together.
  collect: [3, (signed, programs, output) => collect(signed, programs, output)],
  // In the workflow.
  start: [
    0,
    () =>
      checkStart({
        expected: env.LUMEN_EXPECTED_SHA,
        receipt: env.LUMEN_RECEIPT,
        commit: env.GITHUB_SHA,
        main: headOfMain(),
      }),
  ],
  place: [2, (cache, temp) => placeRuntimes(cache, temp, execFileSync)],
  check: [2, (cache, app) => checkRuntimes(cache, app)],
  test: [1, (part) => testPart(part, env)],
  desktop: [0, () => testDesktop(process.cwd(), env)],
  // In the release on Macs, for what its tests on Linux leave out.
  mac: [0, () => testMac(env)],
  report: [
    1,
    (folder) => reportStandalone(folder, env.LUMEN_RECEIPT, env.GITHUB_OUTPUT),
  ],
  accept: [
    1,
    (folder) =>
      acceptStandalone(folder, env.LUMEN_RECEIPT, {
        sums: env.LUMEN_STANDALONE_SUMS,
        version: env.LUMEN_VERSION,
      }),
  ],
};

const [name, ...values] = process.argv.slice(2);
if (!Object.hasOwn(commands, name ?? ''))
  throw new Error(
    `Usage: linux-release.mjs ${Object.keys(commands).join('|')}`
  );
const [count, work] = commands[name];
if (values.length !== count || values.includes(''))
  throw new Error(`${name} takes ${count} arguments`);
await work(...values);
