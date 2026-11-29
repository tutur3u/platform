import { type ArchiveEntry, archiveError } from './file-archive.ts';

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let crc = index;
  for (let bit = 0; bit < 8; bit += 1) {
    crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return crc;
});

export async function expandEntry(
  entry: ArchiveEntry,
  budget: number,
  signal?: AbortSignal
): Promise<Uint8Array<ArrayBuffer>> {
  signal?.throwIfAborted();
  if (entry.size > budget)
    throw archiveError('Declared ZIP expansion exceeds limit');
  const output =
    entry.method === 0 ? entry.payload : new Uint8Array(entry.size);
  if (entry.method === 8) {
    await inflate(entry.payload, output, signal);
  }
  let crc = 0xffffffff;
  for (const byte of output) {
    crc = (crc >>> 8) ^ (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0);
  }
  if (~crc >>> 0 !== entry.crc) throw archiveError('ZIP checksum mismatch');
  return output;
}

async function inflate(
  payload: Uint8Array<ArrayBuffer>,
  output: Uint8Array<ArrayBuffer>,
  signal?: AbortSignal
): Promise<void> {
  let offset = 0;
  const source = new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull(controller) {
      if (offset === payload.length) {
        controller.close();
        return;
      }
      // Feed small compressed chunks so backpressure limits pending output.
      const end = Math.min(offset + 256, payload.length);
      controller.enqueue(payload.subarray(offset, end));
      offset = end;
    },
  });
  let decompressor: DecompressionStream;
  try {
    decompressor = new DecompressionStream('deflate-raw');
  } catch {
    throw archiveError('Raw DEFLATE streaming is unavailable');
  }
  const reader = source.pipeThrough(decompressor, { signal }).getReader();
  let written = 0;
  try {
    for (;;) {
      signal?.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      if (value.byteLength > output.length - written) {
        throw archiveError(
          'Actual ZIP expansion exceeds declared size or limit'
        );
      }
      output.set(value, written);
      written += value.byteLength;
    }
    signal?.throwIfAborted();
    if (written !== output.length)
      throw archiveError('ZIP expanded size mismatch');
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    signal?.throwIfAborted();
    if (error instanceof Error && error.name === 'SheetFileError') throw error;
    throw archiveError('Invalid raw DEFLATE payload');
  } finally {
    reader.releaseLock();
  }
}
