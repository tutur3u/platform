// Turbo hashes this value only for host-sensitive tasks. Don't trust a key
// inherited from the calling shell, or include paths, runner IDs or secrets.
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');

function hashToolchain({ platform, arch, node, abi, bun }) {
  const fields = [platform, arch, node, abi, bun];
  if (!fields.every((field) => typeof field === 'string' && field.length)) {
    throw new Error('Incomplete Turbo toolchain identity.');
  }
  return createHash('sha256').update(JSON.stringify(fields)).digest('hex');
}

function nativeToolchain() {
  const bun = execFileSync('bun', ['--revision'], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH },
    // The first start of a binary can take several seconds on a busy Mac.
    timeout: 60_000,
  }).trim();
  return hashToolchain({
    platform: process.platform,
    arch: process.arch,
    node: process.versions.node,
    abi: process.versions.modules,
    bun,
  });
}

if (require.main === module) console.log(nativeToolchain());

module.exports = { hashToolchain, nativeToolchain };
