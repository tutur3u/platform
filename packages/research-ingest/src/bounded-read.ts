/** The part of an open file this reader uses; a Node `FileHandle` fits it. */
export interface ReadableFile {
  read(
    buffer: Uint8Array,
    offset: number,
    length: number,
    position: number
  ): Promise<{ bytesRead: number }>;
}

/** The most bytes one read buffer holds, whatever size the file reports. */
export const maxReadBufferBytes = 1024 * 1024;
const minReadBufferBytes = 64 * 1024;

/**
 * Reads an open file from its start, stopping one byte past `maxBytes` so the
 * caller can refuse a file that grew after its size check (`size`). Each
 * buffer is filled before the next is made, so short reads cannot pile up
 * nearly empty buffers.
 */
export async function readBounded(
  handle: ReadableFile,
  size: number,
  maxBytes: number
): Promise<Uint8Array> {
  const limit = maxBytes + 1;
  const buffers: Uint8Array[] = [];
  let buffer = new Uint8Array(0);
  let used = 0;
  let length = 0;
  while (length < limit) {
    if (used === buffer.length) {
      buffer = new Uint8Array(
        Math.min(
          limit - length,
          maxReadBufferBytes,
          Math.max(size + 1 - length, minReadBufferBytes)
        )
      );
      buffers.push(buffer);
      used = 0;
    }
    const { bytesRead } = await handle.read(
      buffer,
      used,
      buffer.length - used,
      length
    );
    if (bytesRead === 0) break;
    used += bytesRead;
    length += bytesRead;
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const part of buffers) {
    const filled = part.subarray(0, length - offset);
    bytes.set(filled, offset);
    offset += filled.length;
  }
  return bytes;
}
