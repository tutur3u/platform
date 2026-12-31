import type { TestContext } from 'node:test';
import { join } from 'node:path';
import { Places } from '../src/main/this-mac/places.ts';
import { VISION } from '../src/main/vision/layout.ts';
import { Vision, type VisionOptions } from '../src/main/vision/vision.ts';
import {
  type Board,
  emptyBoard,
  type Item,
  writeBoard,
} from '../src/shared/vision/board.ts';
import { fakeKeychain, temporary } from './this-mac-help.ts';

const chunk = (name: string, data: Buffer) => {
  const head = Buffer.alloc(8);
  head.write(name, 'latin1');
  head.writeUInt32LE(data.length, 4);
  return Buffer.concat([head, data, Buffer.alloc(data.length % 2)]);
};
/** A file with these parts, in the form of WebP. The picture is made up. */
export function webpOf(...parts: [name: string, data: Buffer][]): Buffer {
  const inside = Buffer.concat([
    Buffer.from('WEBP'),
    ...parts.map(([name, data]) => chunk(name, data)),
  ]);
  const head = Buffer.alloc(8);
  head.write('RIFF');
  head.writeUInt32LE(inside.length, 4);
  return Buffer.concat([head, inside]);
}
export function plainPicture(width: number, height: number, body = 'x') {
  const head = Buffer.from([0x10, 0, 0, 0x9d, 0x01, 0x2a, 0, 0, 0, 0]);
  head.writeUInt16LE(width, 6);
  head.writeUInt16LE(height, 8);
  return Buffer.concat([head, Buffer.from(body)]);
}
export function wideHead(width: number, height: number, flags: number) {
  const head = Buffer.alloc(10);
  head[0] = flags;
  head.writeUIntLE(width - 1, 4, 3);
  head.writeUIntLE(height - 1, 7, 3);
  return head;
}
export const photo = (body = 'x', width = 80, height = 60) =>
  webpOf(['VP8 ', plainPicture(width, height, body)]);

export const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const goal = (n: number, more: object = {}) =>
  ({
    kind: 'goal',
    id: uuid(n),
    v: 1,
    ...{ x: 10, y: 20, w: 400, h: 200 },
    ...{ title: `Goal ${n}`, note: '', due: '2027-06-30', progress: 40 },
    ...{ colour: 'mint', links: [] },
    ...more,
  }) as Item;
export const picture = (n: number, id: string) =>
  ({
    kind: 'photo',
    id: uuid(n),
    v: 1,
    ...{ x: 0, y: 0, w: 80, h: 60 },
    ...{ photo: id, alt: 'A made-up hill', fit: 'cover' },
  }) as Item;
export const boardOf = (...items: Item[]): Board => ({
  ...emptyBoard(),
  items,
});
export const textOf = (...items: Item[]) => writeBoard(boardOf(...items));

/** The boards in a folder of their own. `start` opens it as the app does. */
export function boards(
  t: TestContext,
  folder = temporary(t),
  chain = fakeKeychain()
) {
  const root = join(folder, 'Vision Board');
  const clock = { now: new Date(2026, 11, 29, 9) };
  const warnings: unknown[] = [];
  const start = (more: Partial<VisionOptions> = {}) => {
    const vision = new Vision({
      places: new Places(root, VISION),
      keychain: chain.keychain,
      now: () => clock.now,
      refused: async () => null,
      copyFailed: (error) => warnings.push(error),
      ...more,
    });
    t.after(() => vision.close());
    return vision;
  };
  const nextDay = (days = 1) => {
    clock.now = new Date(clock.now.getTime() + days * 86_400_000);
  };
  return { folder, root, chain, clock, warnings, start, nextDay };
}
