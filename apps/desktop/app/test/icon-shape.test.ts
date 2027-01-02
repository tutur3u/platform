import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { inflateSync } from 'node:zlib';
import { ICON_IDS } from '../src/shared/theme/icons.ts';

/** Where the solid part of a picture starts and ends, as parts of its side. */
function tileOf(png: Buffer) {
  const side = png.readUInt32BE(16);
  assert.equal(png.readUInt32BE(20), side);
  // Eight bits each of red, green, blue and alpha, not interlaced.
  assert.deepEqual([...png.subarray(24, 29)], [8, 6, 0, 0, 0]);
  const parts: Buffer[] = [];
  for (let at = 8; at < png.length;) {
    const size = png.readUInt32BE(at);
    if (png.toString('latin1', at + 4, at + 8) === 'IDAT')
      parts.push(png.subarray(at + 8, at + 8 + size));
    at += size + 12;
  }
  const raw = inflateSync(Buffer.concat(parts));
  const width = side * 4;
  let above = new Uint8Array(width);
  let [left, top, right, bottom] = [side, side, -1, -1];
  for (let y = 0; y < side; y += 1) {
    const start = y * (width + 1);
    const line = Uint8Array.from(raw.subarray(start + 1, start + 1 + width));
    for (let x = 0; x < width; x += 1) {
      const a = line[x - 4] ?? 0;
      const b = above[x] ?? 0;
      const c = above[x - 4] ?? 0;
      const [pa, pb, pc] = [b - c, a - c, a + b - 2 * c].map(Math.abs) as [
        number,
        number,
        number,
      ];
      const near = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      const guess = [0, a, b, (a + b) >> 1, near][raw[start] ?? 0] ?? 0;
      line[x] = (line[x] ?? 0) + guess;
      if (x % 4 !== 3 || (line[x] ?? 0) < 230) continue;
      const at = x >> 2;
      [left, right] = [Math.min(left, at), Math.max(right, at)];
      [top, bottom] = [Math.min(top, y), Math.max(bottom, y)];
    }
    above = line;
  }
  return [left, top, right + 1, bottom + 1].map((edge) => edge / side);
}

/** The largest picture of a packed icon. */
function largest(icns: Buffer): Buffer {
  for (let at = 8; at < icns.length; at += icns.readUInt32BE(at + 4))
    if (icns.toString('latin1', at, at + 4) === 'ic10')
      return icns.subarray(at + 8, at + icns.readUInt32BE(at + 4));
  throw new Error('No large picture');
}

test('packed icons and those to choose from have the same size and margin', () => {
  const read = (path: string) =>
    readFileSync(new URL(`../${path}`, import.meta.url));
  const pictures = {
    ...Object.fromEntries(
      ['icon', 'icon-stable', 'icon-dev', 'icon-sandbox'].map((name) => [
        `packed ${name}`,
        largest(read(`packaging/${name}.icns`)),
      ])
    ),
    ...Object.fromEntries(
      ICON_IDS.map((id) => [id, read(`assets/app-icons/plain/${id}.png`)])
    ),
  };
  // macOS wants a tile of 824 in a picture of 1024, with 100 around it.
  const wanted = [100, 100, 924, 924].map((edge) => edge / 1024);
  const isLike = (tile: number[], other: number[]) =>
    tile.every((edge, at) => Math.abs(edge - (other[at] ?? 0)) < 0.004);
  for (const [name, png] of Object.entries(pictures)) {
    const tile = tileOf(png);
    // macOS puts the same margin around a packed tile that comes without one.
    const isFull = name.startsWith('packed') && isLike(tile, [0, 0, 1, 1]);
    assert.ok(isFull || isLike(tile, wanted), `${name}: ${tile}`);
  }
});
