// Adds the licences of Lumen's engine to the list that Canary shows. The engine
// comes in only when the app is signed, so the pages are built without it. The
// texts stand in the engine itself; `engine-notices.txt.br` is a copy of them,
// and `ci-audit.mjs` compares the two before anything is signed.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { brotliDecompressSync } from 'node:zlib';
import { engine } from './ci-pin.mjs';

export const LIST = 'dist/pages/assets/licences.js';
export const notices = {
  size: 1165842,
  sha256: 'c3b9bc12be86e96f33e788d899dc86d126de969756bdee0ef09bf0b1045f2c8f',
};
const TITLE = 'Open-source notices for Lumen ';
const LINE = '='.repeat(78);
const NAMED = `Lumen’s engine, SHA-256 before signing ${engine.sha256}`;
const PROGRAMS = /\nPrograms in this app:\n(?:[^\n]+\n)+/u;

/** The texts, exactly as the engine holds them. */
export function engineNotices(
  packed = readFileSync(new URL('./engine-notices.txt.br', import.meta.url))
) {
  const bytes = brotliDecompressSync(packed, {
    maxOutputLength: notices.size + 1,
  });
  assert.ok(
    bytes.length === notices.size &&
      createHash('sha256').update(bytes).digest('hex') === notices.sha256,
    'These are not the licences of the engine'
  );
  return bytes;
}

const moduleOf = (text) => `export default ${JSON.stringify(text)};\n`;
function textOf(js) {
  const text = JSON.parse(js.slice('export default '.length, -2));
  assert.ok(
    typeof text === 'string' && js === moduleOf(text),
    'Unexpected list of licences'
  );
  return text;
}

/** What follows the packages. The introduction speaks of the app Lumen. */
function section() {
  const text = engineNotices().toString('utf8');
  assert.ok(text.startsWith(TITLE) && text.includes(LINE));
  return `\n${LINE}\nLumen’s engine, which answers in the app. What follows is its own list.\n${LINE}\n\n${text.slice(text.indexOf(LINE))}`;
}

export function complete(js) {
  const text = textOf(js);
  const programs = PROGRAMS.exec(text)?.[0];
  assert.ok(
    programs && !text.includes('Lumen’s engine, '),
    'This list names an engine, or no program'
  );
  return moduleOf(
    text.replace(programs, () => `${programs}${NAMED}\n`) + section()
  );
}

/** Stops unless the list names the pinned engine once and ends in its texts. */
export function assertListed(js) {
  const text = textOf(js);
  const programs = PROGRAMS.exec(text)?.[0] ?? '';
  assert.ok(
    text.split(NAMED).length === 2 &&
      programs.includes(`\n${NAMED}\n`) &&
      text.endsWith(section()),
    'The licences of the engine are missing'
  );
}

/** Stops unless the program holds the same texts, once. */
export function assertSame(program) {
  const at = program.indexOf(TITLE);
  const end = program.indexOf(0, at);
  assert.ok(
    at >= 0 &&
      program.indexOf(TITLE, at + 1) < 0 &&
      program.subarray(at, end).equals(engineNotices()),
    'The engine holds other licences'
  );
}

export function addTo(folder) {
  const path = `${folder}/${LIST}`;
  writeFileSync(path, complete(readFileSync(path, 'utf8')));
  assertListed(readFileSync(path, 'utf8'));
}
