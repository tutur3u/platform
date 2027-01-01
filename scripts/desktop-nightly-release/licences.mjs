// Adds the licences of Lumen's engine, and where the source of its libraries is,
// to the list that Nightly shows. The engine comes in only when the app is
// signed. Its texts stand once, in scripts/desktop-canary, for that one program.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { engine as canary } from '../desktop-canary/ci-pin.mjs';
import {
  assertListed,
  complete as withTexts,
  LIST,
} from '../desktop-canary/licences.mjs';

const ADDRESS = 'https://tuturuuu.com/desktop/download/1.1.0/';
const NAMED = `\\nLumen’s engine, SHA-256 before signing ${canary.sha256}\\n`;
/** Bun and Electron are the same as in 1.1.0, so their sources are too. */
const SOURCES = [
  `FFmpeg source: ${ADDRESS}ffmpeg-source.tar.gz`,
  `WebKit source index: ${ADDRESS}webkit-source.json`,
  `Source for Electron’s LGPL and MPL parts (Blink, libusb, Hunspell, Eigen, Symphonia, NSPR, url_parse): ${ADDRESS}blink-source.json`,
]
  .map((line) => `${line}\\n`)
  .join('');

export function complete(js) {
  const listed = withTexts(js);
  assert.equal(listed.split(NAMED).length, 2);
  return listed.replace(NAMED, () => NAMED + SOURCES);
}

/** Stops unless the list has the texts and the sources of that engine, once. */
export function assertComplete(js, program) {
  assert.equal(
    program,
    canary.sha256,
    'These licences belong to another engine'
  );
  assert.equal(
    js.split(NAMED + SOURCES).length,
    2,
    'The sources of the engine are missing'
  );
  assertListed(js.replace(NAMED + SOURCES, () => NAMED));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  writeFileSync(LIST, complete(readFileSync(LIST, 'utf8')));
