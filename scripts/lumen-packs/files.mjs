export const PREFIX = '/lumen/packs/';

const YEAR = 'public, max-age=31536000, immutable, no-transform';
const LATEST = 'public, max-age=300, no-transform';
const TYPES = {
  zip: 'application/zip',
  webp: 'image/webp',
  json: 'application/json',
  sig: 'text/plain; charset=utf-8',
};

const PACK =
  /^(?=[^/]{1,40}\/)[a-z0-9]+(?:-[a-z0-9]+)*\/\d{1,6}(?:\.\d{1,6}){0,2}\/([0-9a-f]{64})\.(zip|webp)$/u;
const CATALOGUE = /^catalogue\/[1-9]\d{0,8}\.json(\.sig)?$/u;

/**
 * Describes one public path below the prefix, or returns null when nothing may
 * be served there. Files that never change live under `fixed/`, where a bucket
 * lock refuses to replace or delete them. Only `current/` can change.
 */
export function describe(path) {
  if (path === 'catalogue/latest.json')
    return { key: `current/${path}`, type: TYPES.json, cache: LATEST };
  const pack = PACK.exec(path);
  if (pack)
    return {
      key: `fixed/${path}`,
      type: TYPES[pack[2]],
      cache: YEAR,
      sha256: pack[1],
    };
  const catalogue = CATALOGUE.exec(path);
  if (!catalogue) return null;
  return {
    key: `fixed/${path}`,
    type: catalogue[1] ? TYPES.sig : TYPES.json,
    cache: YEAR,
  };
}

/**
 * Reads one byte range. Returns null when the whole file should be sent, which
 * covers malformed and multiple ranges, and false when no byte can match.
 */
export function readRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/iu.exec(header?.trim() ?? '');
  if (!match || (!match[1] && !match[2])) return null;
  if (!match[1]) {
    const length = Math.min(Number(match[2]), size);
    return length > 0 && { offset: size - length, length };
  }
  const offset = Number(match[1]);
  const last = match[2] ? Number(match[2]) : Infinity;
  if (last < offset) return null;
  return offset < size && { offset, length: Math.min(last + 1, size) - offset };
}
