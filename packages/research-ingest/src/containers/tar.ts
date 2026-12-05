import { IngestLimitError, type IngestLimits } from '../types';

export interface TarMember {
  name: string;
  bytes: Uint8Array;
  /** Symlinks and hard links are recorded, never followed. */
  link?: string;
}

function field(bytes: Uint8Array, offset: number, length: number): string {
  const slice = bytes.subarray(offset, offset + length);
  const end = slice.indexOf(0);
  return new TextDecoder().decode(end < 0 ? slice : slice.subarray(0, end));
}

function octal(bytes: Uint8Array, offset: number, length: number): number {
  const text = field(bytes, offset, length).trim();
  if (!/^[0-7]*$/.test(text)) throw new TypeError('Corrupt tar size field');
  return text === '' ? 0 : Number.parseInt(text, 8);
}

function paxPath(data: Uint8Array): string | undefined {
  const text = new TextDecoder().decode(data);
  for (const record of text.split('\n')) {
    const match = /^\d+ path=(.*)$/.exec(record);
    if (match) return match[1];
  }
  return undefined;
}

/** Parses ustar, GNU long names and pax path records with entry and size caps. */
export function readTar(
  bytes: Uint8Array,
  limits: Pick<IngestLimits, 'maxArchiveEntries' | 'maxEntryBytes'>
): TarMember[] {
  const members: TarMember[] = [];
  let offset = 0;
  let longName: string | undefined;
  while (offset + 512 <= bytes.length) {
    const header = bytes.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    const size = octal(header, 124, 12);
    const type = String.fromCharCode(header[156] as number);
    const dataStart = offset + 512;
    if (size > limits.maxEntryBytes)
      throw new IngestLimitError('maxEntryBytes');
    if (dataStart + size > bytes.length)
      throw new TypeError('Truncated tar member');
    const data = bytes.subarray(dataStart, dataStart + size);
    offset = dataStart + Math.ceil(size / 512) * 512;
    if (type === 'L') {
      longName = field(data, 0, data.length);
      continue;
    }
    if (type === 'x') {
      longName = paxPath(data) ?? longName;
      continue;
    }
    if (type === 'g') continue;
    const prefix = field(header, 345, 155);
    const baseName = field(header, 0, 100);
    const name = longName ?? (prefix ? `${prefix}/${baseName}` : baseName);
    longName = undefined;
    if (type === '5') continue;
    if (members.length >= limits.maxArchiveEntries)
      throw new IngestLimitError('maxArchiveEntries');
    if (type === '1' || type === '2') {
      members.push({
        name,
        bytes: new Uint8Array(),
        link: field(header, 157, 100),
      });
      continue;
    }
    if (type === '0' || type === '\u0000' || type === '7')
      members.push({ name, bytes: data.slice() });
  }
  return members;
}
