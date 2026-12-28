// Reads a Turbo task archive without unpacking it, so that only archives of
// plain files are signed. Anything unexpected keeps the task out of the cache.
const fs = require('node:fs');
const path = require('node:path');
const { zstdDecompressSync } = require('node:zlib');

const maxExpanded = 512 * 1024 * 1024;

function text(block, start, length) {
  const field = block.subarray(start, start + length);
  const end = field.indexOf(0);
  return field.toString('utf8', 0, end < 0 ? length : end);
}

function inside(name) {
  const clean = path.posix.normalize(name);
  return (
    !path.posix.isAbsolute(name) && clean !== '..' && !clean.startsWith('../')
  );
}

function paxRecords(data) {
  const records = {};
  for (const line of data.toString('utf8').split('\n')) {
    const match = /^\d+ ([^=]+)=(.*)$/.exec(line);
    if (match) records[match[1]] = match[2];
  }
  return records;
}

function safeTar(tar) {
  let offset = 0;
  let long = {};
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    offset += 512;
    if (header.every((byte) => byte === 0)) continue;
    const size = Number.parseInt(text(header, 124, 12).trim() || '0', 8);
    if (!Number.isSafeInteger(size) || size < 0 || offset + size > tar.length)
      return false;
    const data = tar.subarray(offset, offset + size);
    offset += Math.ceil(size / 512) * 512;
    const type = String.fromCharCode(header[156] || 48);
    if (type === 'g') return false;
    if (type === 'x') {
      const { path: name, linkpath } = paxRecords(data);
      long = { ...long, ...(name && { name }), ...(linkpath && { linkpath }) };
      continue;
    }
    if (type === 'L' || type === 'K') {
      long[type === 'L' ? 'name' : 'linkpath'] = text(data, 0, data.length);
      continue;
    }
    const prefix = text(header, 345, 155);
    const name =
      long.name ?? (prefix ? prefix + '/' : '') + text(header, 0, 100);
    const link = long.linkpath ?? text(header, 157, 100);
    long = {};
    if (!name || !inside(name)) return false;
    if (type === '0' || type === '5') continue;
    if (
      type !== '2' ||
      path.posix.isAbsolute(link) ||
      !inside(path.posix.join(path.posix.dirname(name), link))
    )
      return false;
  }
  return true;
}

function safeArchive(file, limit = maxExpanded) {
  try {
    return safeTar(
      zstdDecompressSync(fs.readFileSync(file), { maxOutputLength: limit })
    );
  } catch {
    return false;
  }
}

module.exports = { safeArchive };
