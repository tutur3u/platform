import { readTar } from '../containers/tar';
import {
  gunzipBounded,
  listZip,
  readZipEntry,
  safeMemberName,
} from '../containers/zip';
import {
  IngestLimitError,
  PageBuilder,
  type ChildFile,
  type Reader,
  type ReaderContext,
} from '../types';

function listing(
  context: ReaderContext,
  children: ChildFile[],
  notes: string[]
): ReturnType<PageBuilder['finish']> {
  const builder = new PageBuilder(context.fileId, context.limits);
  builder.startPage('text');
  for (const child of children)
    builder.add(child.name, 'line', { meta: { bytes: child.bytes.length } });
  for (const note of notes) builder.add(note, 'line');
  return builder.finish(children, notes.length ? ['members-skipped'] : []);
}

function member(name: string, bytes: Uint8Array): ChildFile {
  const safe = safeMemberName(name);
  return {
    name: safe.name || 'member',
    bytes,
    ...(safe.unsafe ? { unsafeName: name } : {}),
  };
}

/**
 * Archives: members become child files for recursive ingest. Extraction is in
 * memory only, so member names never touch the filesystem; unsafe names are
 * rewritten and flagged. Decompression is capped per entry and by ratio.
 */
export const readArchive: Reader = async (bytes, context) => {
  const notes: string[] = [];
  const children: ChildFile[] = [];
  const format = context.detected.format;
  let total = 0;
  const admit = (size: number) => {
    total += size;
    if (total > context.limits.maxEntryBytes * 4)
      throw new IngestLimitError(
        'maxRunBytes',
        'Archive expands beyond the ingest cap'
      );
  };
  if (format === 'zip') {
    for (const entry of listZip(bytes, context.limits)) {
      if (entry.directory) continue;
      try {
        const data = readZipEntry(bytes, entry, context.limits);
        admit(data.length);
        children.push(member(entry.name, data));
      } catch (error) {
        if (error instanceof IngestLimitError && error.limit === 'maxRunBytes')
          throw error;
        notes.push(
          `Skipped ${safeMemberName(entry.name).name}: ${error instanceof Error ? error.message : 'unreadable'}`
        );
      }
    }
  } else if (format === 'tar') {
    for (const entry of readTar(bytes, context.limits)) {
      if (entry.link !== undefined) {
        notes.push(`Link not followed: ${safeMemberName(entry.name).name}`);
        continue;
      }
      admit(entry.bytes.length);
      children.push(member(entry.name, entry.bytes));
    }
  } else if (format === 'gzip') {
    const data = gunzipBounded(bytes, context.limits);
    const inner =
      context.name
        .replace(/^.*[/\\]/, '')
        .replace(/\.(tgz)$/i, '.tar')
        .replace(/\.gz$/i, '') || 'decompressed';
    children.push(
      member(inner === context.name ? `${inner}.out` : inner, data)
    );
  } else {
    throw new TypeError(`${format} archives are retained but not expanded`);
  }
  return listing(context, children, notes);
};
