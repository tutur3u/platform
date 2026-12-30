import { createHash } from 'node:crypto';

/** Intel. Instructions differ in length here, so they are written as the bytes in the file. */
const INTEL = {
  before: 'c35307c7d45d65c5a385a58c4a6cb0bb9499e4e626abdee207c177a77ba666ab',
  after: 'a5d424378a5adedac5fa2ec7af764210235a8b028b79a0a9c08b73511f0a9f27',
  places: [
    [0x71a209, '75e5', 'ebe5'], // BUN_JSC_*: goes on to the next variable, whatever the first letter is
    [0x84d9ec, 'e8ef639b04', '31c00f1f00'], // BUN_OPTIONS
    [0xd072c9, 'e812cb4f04', '31c00f1f00'], // BUN_INSPECT
    [0xd0733a, 'e8a1ca4f04', '31c00f1f00'], // BUN_INSPECT_CONNECT_TO
    [0xda541b, 'e8c0e94504', '31c00f1f00'], // BUN_INTERNAL_WEBVIEW_HOST
    [0xda9993, 'e848a44504', '31c00f1f00'], // BUN_INSPECT_PRELOAD
    [0xefd547, 'e894683004', '31c00f1f00'], // BUN_BE_BUN
    [0x4f8188d, 'e84e252800', '31c00f1f00'], // BUN_OPTIONS
  ],
} as const;

const sha256 = (file: Buffer) => createHash('sha256').update(file).digest('hex');

export function intelEngine(bun: Buffer) {
  if (sha256(bun) !== INTEL.before) throw new Error('Expected the official Intel baseline runtime');
  const file = Buffer.from(bun);
  for (const [place, before, after] of INTEL.places) {
    const old = Buffer.from(before, 'hex');
    const next = Buffer.from(after, 'hex');
    if (old.length !== next.length || !file.subarray(place, place + old.length).equals(old)) {
      throw new Error('Unexpected Intel runtime instructions');
    }
    next.copy(file, place);
  }
  if (sha256(file) !== INTEL.after) throw new Error('Unexpected protected Intel runtime');
  return file;
}
