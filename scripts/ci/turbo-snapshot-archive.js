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

// Accept only ordinary tar members. Extended headers can override both paths
// and sizes, so never try to interpret a subset of their records.
// With `workspace`, every member must lie inside it and the log that Turbo
// writes for a type check must be among them, so that the archive itself
// confirms which task it belongs to.
function safeTar(tar, workspace) {
  if (tar.length % 512) return false;
  let offset = 0;
  let logged = !workspace;
  while (offset + 1024 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0))
      return (
        logged && offset > 0 && tar.subarray(offset).every((byte) => byte === 0)
      );
    const checksum = text(header, 148, 8).trim();
    const sum = header.reduce(
      (total, byte, i) => total + (i >= 148 && i < 156 ? 32 : byte),
      0
    );
    if (!/^[0-7]+$/.test(checksum) || Number.parseInt(checksum, 8) !== sum)
      return false;
    const type = header[156];
    if (![0, 48, 53].includes(type)) return false;
    // GNU tar uses the POSIX prefix area for timestamps and sparse metadata.
    const magic = header.toString('latin1', 257, 265);
    const gnu = magic === 'ustar  \0';
    if (!gnu && magic !== 'ustar\x0000') return false;
    if (gnu && header.subarray(369).some(Boolean)) return false;
    const prefix = gnu ? '' : text(header, 345, 155);
    const name = (prefix ? prefix + '/' : '') + text(header, 0, 100);
    if (
      !name ||
      name.includes('\\') ||
      path.posix.isAbsolute(name) ||
      name.split('/').includes('..') ||
      name.includes('�') ||
      text(header, 157, 100) ||
      (workspace && !name.startsWith(workspace + '/'))
    )
      return false;
    if (workspace && name === workspace + '/.turbo/turbo-type-check.log')
      logged = true;
    const raw = text(header, 124, 12).trim();
    if (!/^[0-7]+$/.test(raw)) return false;
    const size = Number.parseInt(raw, 8);
    if (type === 53 && size !== 0) return false;
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  return false;
}

function safeArchive(file, limit = maxExpanded, allowance, workspace) {
  try {
    const available = Math.min(limit, allowance?.remaining ?? maxExpanded);
    if (available < 1024) return false;
    const tar = zstdDecompressSync(fs.readFileSync(file), {
      maxOutputLength: available,
    });
    if (allowance) allowance.remaining -= tar.length;
    return safeTar(tar, workspace);
  } catch {
    if (allowance) allowance.remaining = 0;
    return false;
  }
}

module.exports = { safeArchive, maxExpanded };
