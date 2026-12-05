import { zlibSync } from 'fflate';
import type { Random } from '../random';

/** Classic 5x7 column font for ASCII 0x20-0x5F; bit 0 is the top row. */
const font =
  '0000000000' +
  '00005f0000' +
  '0007000700' +
  '147f147f14' +
  '242a7f2a12' +
  '2313086462' +
  '3649562050' +
  '0008070300' +
  '001c224100' +
  '0041221c00' +
  '2a1c7f1c2a' +
  '08083e0808' +
  '0080703000' +
  '0808080808' +
  '0000606000' +
  '2010080402' +
  '3e5149453e' +
  '00427f4000' +
  '7249494946' +
  '2141494d33' +
  '1814127f10' +
  '2745454539' +
  '3c4a494931' +
  '4121110907' +
  '3649494936' +
  '464949291e' +
  '0000140000' +
  '0040340000' +
  '0008142241' +
  '1414141414' +
  '0041221408' +
  '0201590906' +
  '3e415d594e' +
  '7c1211127c' +
  '7f49494936' +
  '3e41414122' +
  '7f4141413e' +
  '7f49494941' +
  '7f09090901' +
  '3e41415173' +
  '7f0808087f' +
  '00417f4100' +
  '2040413f01' +
  '7f08142241' +
  '7f40404040' +
  '7f021c027f' +
  '7f0408107f' +
  '3e4141413e' +
  '7f09090906' +
  '3e4151215e' +
  '7f09192946' +
  '2649494932' +
  '03017f0103' +
  '3f4040403f' +
  '1f2040201f' +
  '3f4038403f' +
  '6314081463' +
  '0304780403' +
  '6159494d43' +
  '007f414141' +
  '0204081020' +
  '004141417f' +
  '0402010204' +
  '4040404040';

export interface GrayImage {
  width: number;
  height: number;
  /** One byte per pixel, 0 = black, 255 = white. */
  pixels: Uint8Array;
}

function glyphColumn(code: number, column: number): number {
  const index = code >= 0x20 && code <= 0x5f ? code - 0x20 : 0;
  return Number.parseInt(
    font.slice(index * 10 + column * 2, index * 10 + column * 2 + 2),
    16
  );
}

const scale = 2;
const cell = 6 * scale;
const lineHeight = 10 * scale;
const margin = 24;

/** Draws upper-case ASCII lines on a white page. */
export function drawText(lines: readonly string[]): GrayImage {
  const columns = Math.max(1, ...lines.map((line) => line.length));
  const width = margin * 2 + columns * cell;
  const height = margin * 2 + lines.length * lineHeight;
  const pixels = new Uint8Array(width * height).fill(255);
  lines.forEach((line, row) => {
    for (let position = 0; position < line.length; position++) {
      const code = line.charCodeAt(position);
      for (let column = 0; column < 5; column++) {
        const bits = glyphColumn(code, column);
        for (let bit = 0; bit < 8; bit++) {
          if (!(bits & (1 << bit))) continue;
          for (let dy = 0; dy < scale; dy++) {
            for (let dx = 0; dx < scale; dx++) {
              const x = margin + position * cell + column * scale + dx;
              const y = margin + row * lineHeight + bit * scale + dy;
              pixels[y * width + x] = 20;
            }
          }
        }
      }
    }
  });
  return { width, height, pixels };
}

/** Rotates by a quarter-turn multiple, then skews slightly, like a hand-fed scan. */
export function rotate(
  image: GrayImage,
  quarterTurns: number,
  skewDegrees: number
): GrayImage {
  let current = image;
  for (let turn = 0; turn < ((quarterTurns % 4) + 4) % 4; turn++) {
    const { width, height, pixels } = current;
    const next = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++)
        next[x * height + (height - 1 - y)] = pixels[y * width + x] as number;
    }
    current = { width: height, height: width, pixels: next };
  }
  if (skewDegrees === 0) return current;
  const shear = Math.tan((skewDegrees * Math.PI) / 180);
  const extra = Math.ceil(Math.abs(shear) * current.height);
  const width = current.width + extra;
  const pixels = new Uint8Array(width * current.height).fill(255);
  for (let y = 0; y < current.height; y++) {
    const offset = Math.round(
      (shear >= 0 ? current.height - 1 - y : y) * Math.abs(shear)
    );
    for (let x = 0; x < current.width; x++) {
      pixels[y * width + x + offset] = current.pixels[
        y * current.width + x
      ] as number;
    }
  }
  return { width, height: current.height, pixels };
}

/** Adds speckle, salt-and-pepper noise and an uneven paper tone. */
export function addNoise(
  random: Random,
  image: GrayImage,
  density: number
): GrayImage {
  const pixels = image.pixels.slice();
  for (let index = 0; index < pixels.length; index++) {
    const value = pixels[index] as number;
    if (random.chance(density)) pixels[index] = random.chance(0.5) ? 0 : 255;
    else if (value > 200) pixels[index] = 235 + random.int(0, 20);
  }
  return { ...image, pixels };
}

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes)
    crc = (crcTable[(crc ^ byte) & 0xff] as number) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let index = 0; index < 4; index++)
    out[4 + index] = type.charCodeAt(index);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** Encodes an 8-bit grayscale PNG deterministically. */
export function encodePng(image: GrayImage): Uint8Array {
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, image.width);
  view.setUint32(4, image.height);
  header[8] = 8;
  header[9] = 0;
  const raw = new Uint8Array((image.width + 1) * image.height);
  for (let y = 0; y < image.height; y++) {
    raw.set(
      image.pixels.subarray(y * image.width, (y + 1) * image.width),
      y * (image.width + 1) + 1
    );
  }
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', zlibSync(raw, { level: 6 })),
    chunk('IEND', new Uint8Array()),
  ];
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
