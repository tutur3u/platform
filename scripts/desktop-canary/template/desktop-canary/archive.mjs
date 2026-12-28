import { closeSync, openSync, readSync } from 'node:fs';

/** One file out of the app's archive, without unpacking the rest. */
export function fromArchive(file, path) {
  const archive = openSync(file, 'r');
  try {
    const read = (length, at) => {
      const bytes = Buffer.alloc(length);
      if (readSync(archive, bytes, 0, length, at) !== length)
        throw new Error('The archive is too short');
      return bytes;
    };
    const sizes = read(16, 0);
    const header = JSON.parse(read(sizes.readUInt32LE(12), 16).toString());
    let entry = header;
    for (const name of path.split('/')) entry = entry?.files?.[name];
    if (!entry?.offset) throw new Error(`The archive has no ${path}`);
    return read(entry.size, 8 + sizes.readUInt32LE(4) + Number(entry.offset));
  } finally {
    closeSync(archive);
  }
}
