import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { engine } from '../../desktop-stable/engine-pin.mjs';
import { versionOf } from './identity.mjs';

const source = '01f67b744e4dcb198e8fdcba5f8e54cc2fa4988b';
const json = (path) => JSON.parse(readFileSync(path, 'utf8'));
const formatted = (value) => JSON.stringify(value, null, 2);
const build = 'src/shared/build.ts';
const record = 'packaging/engine.json';
const builder = 'packaging/electron-builder.json';

function noOldRecord(bytes) {
  for (const token of [
    engine.commit,
    engine.sha256,
    'Open-source notices for Lumen 0.7.0',
    '"engine": "0.7.0"',
  ]) {
    assert.ok(!bytes.includes(token), 'Stale service record');
  }
}

function checked({ target, receipt, version, program, expectedCommit }) {
  assert.ok(['linux-x64', 'windows-x64', 'darwin-x64'].includes(target));
  if (receipt === null) {
    assert.equal(program, null);
    assert.equal(version, null);
    return {};
  }
  const commit = target === 'linux-x64' ? source : expectedCommit;
  assert.match(commit, /^[0-9a-f]{40}$/u);
  assert.equal(version, versionOf(target));
  assert.equal(receipt.commit, commit);
  assert.equal(receipt.target, target);
  assert.deepEqual(receipt.contract, {
    writeFormat: 23,
    readFormats: [23],
    features: ['chat', 'models', 'settings', 'web-state'],
    protections: ['refuse-missing-database', 'refuse-newer-format'],
  });
  const bytes = readFileSync(program);
  assert.equal(receipt.size, bytes.length);
  assert.equal(
    receipt.sha256,
    createHash('sha256').update(bytes).digest('hex')
  );
  noOldRecord(bytes);
  const title = 'Open-source notices for Lumen ';
  const start = bytes.indexOf(title);
  const end = bytes.indexOf(0, start);
  assert.ok(
    start >= 0 && end > start && bytes.indexOf(title, start + 1) === -1,
    'Missing or duplicate service notices'
  );
  const notices = bytes.toString('utf8', start, end);
  assert.ok(
    notices.includes('='.repeat(78)) &&
      ['service', version].includes(
        notices.slice(title.length).split(/\r?\n/u, 1)[0]
      ),
    'Unexpected service notices'
  );
  return {
    version,
    name: version,
    commit,
    sha256: {
      ['lumen-' + target + (target === 'windows-x64' ? '.exe' : '')]:
        receipt.sha256,
    },
  };
}

export function writeEngineRecord(options) {
  const { app, receipt, version } = options;
  const data = checked(options);
  const path = join(app, build);
  const text = readFileSync(path, 'utf8');
  const old = formatted({
    commit: source,
    engine: engine.name,
    format: Number(engine.lumenFormat),
  });
  assert.equal(text.split(old).length, 2);
  const format = receipt?.contract.writeFormat ?? null;
  const next = formatted({ commit: source, engine: version, format });
  const config = json(join(app, builder));
  if (format === null) delete config.mac.extendInfo.LumenDataFormat;
  else config.mac.extendInfo.LumenDataFormat = String(format);
  writeFileSync(join(app, builder), formatted(config) + '\n');
  writeFileSync(path, text.replace(old, next));
  writeFileSync(join(app, record), formatted(data) + '\n');
}

export function verifyEngineRecord(options) {
  const { app, asar, version, receipt } = options;
  assert.deepEqual(json(join(app, record)), checked(options));
  const format = receipt?.contract.writeFormat ?? null;
  assert.equal(
    json(join(app, builder)).mac.extendInfo.LumenDataFormat,
    format === null ? undefined : String(format)
  );
  const metadata = formatted({ commit: source, engine: version, format });
  assert.ok(readFileSync(join(app, build), 'utf8').includes(metadata));
  const archive = readFileSync(asar);
  noOldRecord(archive);
  assert.ok(archive.includes(source), 'Missing application source');
  const compiled = readFileSync(join(app, 'dist/shared/build.js'));
  assert.ok(archive.includes(compiled), 'Packaged build metadata differs');
  const match = compiled
    .toString('utf8')
    .match(/export const SOURCE = (\{[^}]+\});/u);
  assert.ok(match, 'Missing source metadata');
  assert.deepEqual(JSON.parse(match[1]), JSON.parse(metadata));
}
