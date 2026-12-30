export type Entry = [name: string, content: string | Uint8Array];

const [read, unread] = ['ab', 'cd'].map((part) => part.repeat(32));
const input = { collectionId: 'c1', kind: 'file', origin: 'upload', ts: 1 };
const own = { lens: {}, synthetic: 0 };

/** What the engine writes, in its order: a text it could read and one not. */
export const ENTRIES: Entry[] = [
  [
    'processed.json',
    '{"format":"lumen-export","version":1,"exportedAt":"2026-01-02T03:04:05.000Z","collections":[]}',
  ],
  [
    'raw-inputs.json',
    JSON.stringify({
      version: 1,
      inputs: [
        {
          ...{ id: 'a-1', ...input, ...own, hash: read, bytes: 512 },
          ...{ mime: 'text/plain', title: 'one.txt', error: null },
          ...{
            originalPath: `raw/${read}`,
            extractedPath: 'extracted/a-1.txt',
          },
        },
        {
          ...{ id: 'a-2', ...input, ...own, hash: unread, bytes: 1_300 },
          ...{ mime: 'image/png', title: 'two.png', error: 'no_text' },
          ...{ originalPath: `raw/${unread}`, extractedPath: null },
        },
      ],
    }),
  ],
  ['facts.json', '{"version":1,"facts":[],"sources":[]}'],
  ['extracted/a-1.txt', 'x'.repeat(512)],
  [`raw/${read}`, 'x'.repeat(512)],
  [`raw/${unread}`, new Uint8Array(1_300).fill(7)],
];

/** One head of 512 bytes, as the engine 0.7.0 writes it. */
export function headOf(name: string, size: number): Buffer {
  const head = Buffer.alloc(512);
  head.write(name, 0, 100, 'ascii');
  head.write('0000600\0', 100, 'ascii');
  head.write('0000000\0', 108, 'ascii');
  head.write('0000000\0', 116, 'ascii');
  head.write(`${size.toString(8).padStart(11, '0')}\0`, 124, 'ascii');
  head.write('00000000000\0', 136, 'ascii');
  head.fill(32, 148, 156);
  head.write('0', 156, 'ascii');
  head.write('ustar\0', 257, 'ascii');
  head.write('00', 263, 'ascii');
  const sum = head.reduce((all, byte) => all + byte, 0);
  head.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'ascii');
  return head;
}

/** A TAR file with its end of two empty blocks. */
export function archiveOf(entries: Entry[]): Buffer<ArrayBuffer> {
  const parts = entries.flatMap(([name, content]) => {
    const bytes = Buffer.from(content);
    const rest = (512 - (bytes.length % 512)) % 512;
    return [headOf(name, bytes.length), bytes, Buffer.alloc(rest)];
  });
  return Buffer.concat([...parts, Buffer.alloc(1_024)]);
}
