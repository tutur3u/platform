import type { DocumentKind } from '@tuturuuu/research-core';
import { CfbFile, cfbSignature } from './containers/cfb';
import { listZip } from './containers/zip';
import {
  defaultIngestLimits,
  type DetectedFormat,
  type DetectedType,
} from './types';

const formats: Record<
  DetectedFormat,
  { kind: DocumentKind; mediaType: string }
> = {
  pdf: { kind: 'pdf', mediaType: 'application/pdf' },
  image: { kind: 'image', mediaType: 'image/octet-stream' },
  audio: { kind: 'audio', mediaType: 'audio/octet-stream' },
  eml: { kind: 'email', mediaType: 'message/rfc822' },
  mbox: { kind: 'email', mediaType: 'application/mbox' },
  msg: { kind: 'email', mediaType: 'application/vnd.ms-outlook' },
  docx: {
    kind: 'office',
    mediaType:
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  },
  xlsx: {
    kind: 'office',
    mediaType:
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  },
  pptx: {
    kind: 'office',
    mediaType:
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  },
  odf: { kind: 'office', mediaType: 'application/vnd.oasis.opendocument' },
  doc: { kind: 'office', mediaType: 'application/msword' },
  xls: { kind: 'office', mediaType: 'application/vnd.ms-excel' },
  ppt: { kind: 'office', mediaType: 'application/vnd.ms-powerpoint' },
  csv: { kind: 'csv', mediaType: 'text/csv' },
  text: { kind: 'text', mediaType: 'text/plain' },
  zip: { kind: 'archive', mediaType: 'application/zip' },
  tar: { kind: 'archive', mediaType: 'application/x-tar' },
  gzip: { kind: 'archive', mediaType: 'application/gzip' },
  '7z': { kind: 'archive', mediaType: 'application/x-7z-compressed' },
  rar: { kind: 'archive', mediaType: 'application/vnd.rar' },
  unknown: { kind: 'unknown', mediaType: 'application/octet-stream' },
};

function detected(
  format: DetectedFormat,
  evidence: DetectedType['evidence'],
  mediaType?: string
): DetectedType {
  const base = formats[format];
  return {
    format,
    kind: base.kind,
    mediaType: mediaType ?? base.mediaType,
    evidence,
  };
}

function startsWith(
  bytes: Uint8Array,
  signature: readonly number[],
  offset = 0
): boolean {
  return signature.every((value, index) => bytes[offset + index] === value);
}

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(offset, offset + length));
}

function extensionOf(name: string): string {
  const base = name.split(/[/\\]/).at(-1) ?? '';
  return base.includes('.') ? (base.split('.').at(-1) ?? '').toLowerCase() : '';
}

function sniffZip(bytes: Uint8Array): DetectedType {
  try {
    const names = listZip(bytes, defaultIngestLimits).map(
      (entry) => entry.name
    );
    if (names.includes('[Content_Types].xml')) {
      if (names.some((name) => name.startsWith('word/')))
        return detected('docx', 'container');
      if (names.some((name) => name.startsWith('xl/')))
        return detected('xlsx', 'container');
      if (names.some((name) => name.startsWith('ppt/')))
        return detected('pptx', 'container');
    }
    if (names.includes('mimetype') && names.includes('content.xml'))
      return detected('odf', 'container');
  } catch {
    // A damaged directory is still a zip by signature; the archive reader reports it.
  }
  return detected('zip', 'magic');
}

function sniffCfb(bytes: Uint8Array): DetectedType {
  try {
    const file = new CfbFile(bytes, defaultIngestLimits.maxEntryBytes);
    const top = new Set(
      file.entries
        .filter((entry) => !entry.path.includes('/'))
        .map((entry) => entry.name)
    );
    if (top.has('WordDocument')) return detected('doc', 'container');
    if (top.has('Workbook') || top.has('Book'))
      return detected('xls', 'container');
    if (top.has('PowerPoint Document')) return detected('ppt', 'container');
    if (
      [...top].some(
        (name) =>
          name.startsWith('__substg1.0_') || name === '__properties_version1.0'
      )
    ) {
      return detected('msg', 'container');
    }
  } catch {
    // Fall through: an unreadable compound file is retained as unknown.
  }
  return detected('unknown', 'magic', 'application/x-ole-storage');
}

function decodeUtf8(bytes: Uint8Array): string | null {
  const sample = bytes.subarray(0, 64 * 1024);
  if (sample.includes(0)) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(sample);
  } catch {
    // A multi-byte sequence cut at the sample edge is still text.
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(
        sample.subarray(0, Math.max(0, sample.length - 3))
      );
    } catch {
      return null;
    }
  }
}

const headerLine = /^[A-Za-z][A-Za-z0-9-]*:[ \t]?/;

function looksLikeMail(text: string): boolean {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/, 40);
  let headers = 0;
  let known = 0;
  for (const line of lines) {
    if (line === '') break;
    if (/^[ \t]/.test(line)) continue;
    if (!headerLine.test(line)) return false;
    headers++;
    if (
      /^(from|to|subject|date|received|message-id|mime-version|return-path):/i.test(
        line
      )
    )
      known++;
  }
  return headers >= 2 && known >= 2;
}

function looksLikeCsv(text: string, extension: string): boolean {
  const lines = text
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '')
    .slice(0, 20);
  if (lines.length < 2) return extension === 'csv' || extension === 'tsv';
  for (const delimiter of [',', ';', '\t', '|']) {
    const counts = lines.map((line) => line.split(delimiter).length - 1);
    if ((counts[0] ?? 0) >= 1 && counts.every((count) => count === counts[0]))
      return true;
  }
  return false;
}

/**
 * Detects a file's real format from its bytes. The filename extension only
 * breaks ties between text formats; a renamed binary is still recognized.
 */
export function sniff(bytes: Uint8Array, name: string): DetectedType {
  const extension = extensionOf(name);
  const head = ascii(bytes, 0, Math.min(bytes.length, 1024));
  if (head.includes('%PDF-')) return detected('pdf', 'magic');
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47]))
    return detected('image', 'magic', 'image/png');
  if (startsWith(bytes, [0xff, 0xd8, 0xff]))
    return detected('image', 'magic', 'image/jpeg');
  if (head.startsWith('GIF87a') || head.startsWith('GIF89a'))
    return detected('image', 'magic', 'image/gif');
  if (head.startsWith('RIFF') && ascii(bytes, 8, 4) === 'WEBP')
    return detected('image', 'magic', 'image/webp');
  if (head.startsWith('II*\u0000') || head.startsWith('MM\u0000*'))
    return detected('image', 'magic', 'image/tiff');
  if (
    head.startsWith('BM') &&
    bytes.length > 26 &&
    ['bmp', 'dib'].includes(extension)
  )
    return detected('image', 'magic', 'image/bmp');
  if (ascii(bytes, 4, 4) === 'ftyp') {
    const brand = ascii(bytes, 8, 4);
    if (/^(heic|heix|mif1|msf1|avif)$/.test(brand))
      return detected(
        'image',
        'magic',
        brand === 'avif' ? 'image/avif' : 'image/heic'
      );
    if (/^(M4A |M4B |mp42|isom|dash)$/.test(brand))
      return detected('audio', 'magic', 'audio/mp4');
  }
  if (
    head.startsWith('ID3') ||
    (bytes[0] === 0xff &&
      ((bytes[1] ?? 0) & 0xe0) === 0xe0 &&
      extension !== 'jpg')
  ) {
    return detected('audio', 'magic', 'audio/mpeg');
  }
  if (head.startsWith('RIFF') && ascii(bytes, 8, 4) === 'WAVE')
    return detected('audio', 'magic', 'audio/wav');
  if (head.startsWith('OggS')) return detected('audio', 'magic', 'audio/ogg');
  if (head.startsWith('fLaC')) return detected('audio', 'magic', 'audio/flac');
  if (
    startsWith(bytes, [0x50, 0x4b, 0x03, 0x04]) ||
    startsWith(bytes, [0x50, 0x4b, 0x05, 0x06])
  )
    return sniffZip(bytes);
  if (startsWith(bytes, cfbSignature)) return sniffCfb(bytes);
  if (startsWith(bytes, [0x1f, 0x8b])) return detected('gzip', 'magic');
  if (ascii(bytes, 257, 5) === 'ustar') return detected('tar', 'magic');
  if (startsWith(bytes, [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c]))
    return detected('7z', 'magic');
  if (head.startsWith('Rar!\u001a\u0007')) return detected('rar', 'magic');

  const text = decodeUtf8(bytes);
  if (text === null) return detected('unknown', 'none');
  const body = text.replace(/^﻿/, '');
  if (
    /^From \S+/.test(body) &&
    looksLikeMail(body.slice(body.indexOf('\n') + 1))
  )
    return detected('mbox', 'content');
  if (looksLikeMail(body)) return detected('eml', 'content');
  if (extension === 'tsv')
    return detected('csv', 'extension', 'text/tab-separated-values');
  if (
    looksLikeCsv(body, extension) &&
    !['txt', 'md', 'log', 'json', 'xml', 'html'].includes(extension)
  ) {
    return detected('csv', extension === 'csv' ? 'extension' : 'content');
  }
  return detected('text', 'content');
}
