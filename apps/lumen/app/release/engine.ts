import { createHash } from 'node:crypto';

/**
 * Lumen's program for the Mac takes its settings from Lumen only, never from variables that are meant for the Bun inside it.
 * Bun has no switch for that in the version used here, so the build makes the program from a copy of Bun that does not look
 * at them. Exactly this Bun, exactly these places. For another version, tools/engine-places.ts makes a new table.
 */
const BUN = '1.4.4';
const BEFORE = '0a2237cdcfa0d16ef501d9acca9f0026309ef348bea7393a64e8d1e3609565cc';
const AFTER = '9d0ff95681b3762ec42a25d9c842b43ae34678c9503f9459e6626430e3a504e6';
/** Place in the file, what stands there, and what takes its place: "not set" instead of a call of getenv. */
const PLACES: [place: number, before: number, after: number][] = [
  [0xb1b4, 0x95258d10, 0xaa1f03e0], // BUN_INTERNAL_WEBVIEW_HOST
  [0xbac8, 0x95258acb, 0xaa1f03e0], // BUN_BE_BUN
  [0xdb28, 0x952582b3, 0xaa1f03e0], // BUN_OPTIONS
  [0x13324, 0x95256cb4, 0xaa1f03e0], // BUN_INSPECT_PRELOAD
  [0x3d32c, 0x7101093f, 0x7104013f], // BUN_JSC_*: compares the first letter with a value that no letter has
  [0x55ea0, 0x952461d5, 0xaa1f03e0], // BUN_INSPECT
  [0x55f10, 0x952461b9, 0xaa1f03e0], // BUN_INSPECT_CONNECT_TO
  [0x52d1c4, 0x9511050c, 0xaa1f03e0], // BUN_OPTIONS
];

const sha256 = (file: Buffer) => createHash('sha256').update(file).digest('hex');

/** The changed copy of Bun. Any other Bun, or any other result, stops the build. */
export function closedEngine(bun: Buffer) {
  if (sha256(bun) !== BEFORE) throw new Error(`The program for the Mac is made with the official Bun ${BUN} only. See release/engine.ts`);
  const file = Buffer.from(bun);
  for (const [place, before, after] of PLACES) {
    if (file.readUInt32LE(place) !== before) throw new Error(`Bun is different at ${place.toString(16)}`);
    file.writeUInt32LE(after, place);
  }
  if (sha256(file) !== AFTER) throw new Error('The changed Bun is not the expected one');
  return file;
}
