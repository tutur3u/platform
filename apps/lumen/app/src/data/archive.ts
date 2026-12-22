import { LumenError } from '../errors';

export interface ArchiveEntry {
  name: string;
  content: Blob;
}
const BLOCK = 512;

function header(entry: ArchiveEntry) {
  if (!/^[a-zA-Z0-9._/-]{1,99}$/.test(entry.name) || entry.name.startsWith('/') ||
    entry.name.split('/').some((part) => !part || part === '.' || part === '..') ||
    entry.content.size > 0o77777777777) throw new LumenError('data_invalid');
  const result = Buffer.alloc(BLOCK);
  result.write(entry.name, 0, 100, 'ascii');
  result.write('0000600\0', 100, 'ascii');
  result.write('0000000\0', 108, 'ascii');
  result.write('0000000\0', 116, 'ascii');
  result.write(entry.content.size.toString(8).padStart(11, '0') + '\0', 124, 'ascii');
  result.write('00000000000\0', 136, 'ascii');
  result.fill(32, 148, 156);
  result.write('0', 156, 'ascii');
  result.write('ustar\0', 257, 'ascii');
  result.write('00', 263, 'ascii');
  const checksum = result.reduce((sum, byte) => sum + byte, 0);
  result.write(checksum.toString(8).padStart(6, '0') + '\0 ', 148, 'ascii');
  return result;
}

async function* archive(entries: Iterable<ArchiveEntry>) {
  for (const entry of entries) {
    yield header(entry);
    const reader = entry.content.stream().getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        yield value;
      }
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
    const remainder = entry.content.size % BLOCK;
    if (remainder) yield new Uint8Array(BLOCK - remainder);
  }
  yield new Uint8Array(BLOCK * 2);
}

export function archiveResponse(fileName: string, entries: Iterable<ArchiveEntry>) {
  const chunks = archive(entries);
  return new Response(new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { done, value } = await chunks.next();
      if (done) controller.close();
      else controller.enqueue(value);
    },
    async cancel() { await chunks.return(undefined); },
  }), {
    headers: { 'content-type': 'application/x-tar', 'content-disposition': `attachment; filename="${fileName}"` },
  });
}
