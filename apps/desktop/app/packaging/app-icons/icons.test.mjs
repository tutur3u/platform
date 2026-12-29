/**
 * node --test icons.test.mjs checks the sources. With APP_ICONS=OUT it also
 * checks the pictures that export.mjs wrote to OUT.
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { inflateSync } from 'node:zlib';
import { CHANNEL_IDS, ICONS } from './source/all-icons.mjs';
import {
  CANVAS,
  CORNER,
  drawIcon,
  MARK,
  SIGNS,
  TILE,
  TILE_PATH,
} from './source/family.mjs';

const SAVED_IDS = [
  'night-sky',
  'light',
  'dark',
  'ink',
  'peach',
  'matcha',
  'blueberry',
  'lavender',
  'sunrise',
  'neon',
  'blueprint',
  'tet',
];
const ids = ICONS.map(({ id }) => id);

test('there are at least 24 icons, and every saved one is still there', () => {
  assert.ok(ids.length >= 24);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) assert.match(id, /^[a-z]+(-[a-z]+)*$/);
  for (const id of [...SAVED_IDS, ...CHANNEL_IDS])
    assert.ok(ids.includes(id), id);
});

test('every icon has its own name in both languages', () => {
  for (const language of ['en', 'vi']) {
    const names = ICONS.map((icon) => icon[language]);
    assert.ok(
      names.every((name) => name?.trim() === name && name.length <= 20)
    );
    assert.equal(new Set(names).size, names.length);
  }
});

test('every icon keeps the tile and the whole mark, and takes nothing from outside', () => {
  for (const icon of ICONS) {
    const svg = drawIcon(icon);
    assert.ok(
      svg.includes(`<path d="${TILE_PATH}" fill="#fff"/></mask>`),
      icon.id
    );
    for (const part of MARK) assert.ok(svg.includes(part), icon.id);
    assert.doesNotMatch(svg, /undefined|NaN|<image|<text|href=/, icon.id);
    const known = new Set(
      [...svg.matchAll(/ id="([^"]+)"/g)].map(([, id]) => id)
    );
    for (const [, id] of svg.matchAll(/url\(#([^)]+)\)/g))
      assert.ok(known.has(id), `${icon.id}: ${id}`);
  }
});

/** Reads an 8-bit RGBA PNG without interlacing, as Chrome writes it. */
function readPng(path) {
  const file = readFileSync(path);
  assert.equal(file.toString('latin1', 1, 4), 'PNG', path);
  const [width, height] = [file.readUInt32BE(16), file.readUInt32BE(20)];
  assert.deepEqual(
    [...file.subarray(24, 29)],
    [8, 6, 0, 0, 0],
    `${path}: RGBA`
  );
  const data = [];
  for (let at = 8; at < file.length; at += file.readUInt32BE(at) + 12)
    if (file.toString('latin1', at + 4, at + 8) === 'IDAT')
      data.push(file.subarray(at + 8, at + 8 + file.readUInt32BE(at)));
  const raw = inflateSync(Buffer.concat(data));
  const line = width * 4;
  const pixels = Buffer.alloc(line * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (line + 1)];
    for (let x = 0; x < line; x++) {
      const at = y * line + x;
      const left = x < 4 ? 0 : pixels[at - 4];
      const up = y ? pixels[at - line] : 0;
      const corner = x < 4 || !y ? 0 : pixels[at - line - 4];
      let guess = [0, left, up, (left + up) >> 1][filter];
      if (filter === 4) {
        const [a, b, c] = [left, up, corner].map((n) =>
          Math.abs(left + up - corner - n)
        );
        guess = a <= b && a <= c ? left : b <= c ? up : corner;
      }
      pixels[at] = raw[y * (line + 1) + 1 + x] + guess;
    }
  }
  const outline = () =>
    Buffer.from({ length: width * height }, (_, i) => pixels[i * 4 + 3]);
  return {
    width,
    height,
    outline,
    at: (x, y) => pixels.subarray((y * width + x) * 4, (y * width + x) * 4 + 4),
  };
}

/** The colours of the tile on a 32 px grid: what is left of an icon when small. */
function small(picture) {
  const step = (TILE.to - TILE.from) / 32;
  const colours = [];
  for (let row = 0; row < 32; row++)
    for (let column = 0; column < 32; column++) {
      const sum = [0, 0, 0];
      for (let i = 0; i < 16; i++) {
        const pixel = picture.at(
          Math.floor(TILE.from + (column + ((i % 4) + 0.5) / 4) * step),
          Math.floor(TILE.from + (row + (Math.floor(i / 4) + 0.5) / 4) * step)
        );
        for (const channel of [0, 1, 2])
          sum[channel] += (pixel[channel] * pixel[3]) / 255 / 16;
      }
      colours.push(...sum);
    }
  return colours;
}
const apart = (a, b) =>
  a.reduce((sum, value, i) => sum + Math.abs(value - b[i]), 0) / a.length;

const out = process.env.APP_ICONS;
test(
  'the exported pictures are complete and have the exact tile',
  { skip: !out && 'APP_ICONS is not set' },
  () => {
    assert.deepEqual(
      JSON.parse(readFileSync(join(out, 'names.json'), 'utf8')),
      ICONS.map(({ id, en, vi }) => ({ id, en, vi }))
    );
    const looks = new Map();
    let outline;
    for (const folder of [
      'master',
      ...Object.keys(SIGNS).map((sign) => `marked/${sign}`),
    ]) {
      assert.deepEqual(
        readdirSync(join(out, folder)).toSorted(),
        ids.map((id) => `${id}.png`).toSorted()
      );
      for (const id of ids) {
        const name = `${folder}/${id}`;
        const picture = readPng(join(out, folder, `${id}.png`));
        assert.deepEqual(
          [picture.width, picture.height],
          [CANVAS, CANVAS],
          name
        );
        const alpha = (x, y) => picture.at(x, y)[3];
        const last = CANVAS - 1;
        for (let i = 0; i < CANVAS; i++) {
          for (let near = 0; near < TILE.from; near++)
            assert.equal(
              alpha(i, near) +
                alpha(near, i) +
                alpha(i, last - near) +
                alpha(last - near, i),
              0,
              `${name}: outside`
            );
          if (i >= TILE.from + CORNER * 1.54 && i < TILE.to - CORNER * 1.54)
            for (const edge of [TILE.from, TILE.to - 1]) {
              assert.equal(alpha(i, edge), 255, `${name}: edge`);
              assert.equal(alpha(edge, i), 255, `${name}: edge`);
            }
        }
        // Where macOS's own mask crosses these lines, measured from the left.
        for (const [y, x] of [
          [105, 283],
          [120, 226],
          [163, 162],
          [250, 112],
        ])
          for (const [px, py] of [
            [x, y],
            [last - x, y],
            [x, last - y],
            [last - x, last - y],
          ]) {
            const outwards = px < CANVAS / 2 ? -4 : 4;
            assert.equal(alpha(px + outwards, py), 0, `${name}: corner`);
            assert.equal(alpha(px - outwards, py), 255, `${name}: corner`);
          }
        const shape = picture.outline();
        outline ??= shape;
        assert.ok(shape.equals(outline), `${name}: another outline`);
        if (folder === 'master') looks.set(id, small(picture));
      }
    }
    for (const [i, id] of ids.entries())
      for (const other of ids.slice(i + 1)) {
        const distance = apart(looks.get(id), looks.get(other));
        assert.ok(
          distance > 12,
          `${id} and ${other} look alike at 32 px: ${distance.toFixed(1)}`
        );
      }
  }
);

test(
  'the sets for the app are complete, in both sizes',
  { skip: !out && 'APP_ICONS is not set' },
  () => {
    for (const [folder, size] of [
      ['', 512],
      ['small', 160],
    ]) {
      let outline;
      for (const set of ['plain', ...Object.keys(SIGNS)]) {
        const place = join(out, 'app', set, folder);
        assert.deepEqual(
          readdirSync(place)
            .filter((name) => name !== 'small')
            .toSorted(),
          ids.map((id) => `${id}.png`).toSorted()
        );
        for (const id of ids) {
          const picture = readPng(join(place, `${id}.png`));
          assert.deepEqual(
            [picture.width, picture.height],
            [size, size],
            `${set}/${id}`
          );
          const shape = picture.outline();
          outline ??= shape;
          assert.ok(
            shape.equals(outline),
            `${set}/${id}: another outline at ${size} px`
          );
          const near = Math.floor((TILE.from * size) / CANVAS);
          const middle = size / 2;
          for (const [x, y] of [
            [near - 1, middle],
            [middle, near - 1],
            [size - near, middle],
            [middle, size - near],
          ])
            assert.equal(picture.at(x, y)[3], 0, `${set}/${id}: margin`);
          for (const [x, y] of [
            [near + 1, middle],
            [middle, near + 1],
            [size - near - 2, middle],
            [middle, size - near - 2],
          ])
            assert.equal(picture.at(x, y)[3], 255, `${set}/${id}: tile`);
        }
      }
    }
  }
);
