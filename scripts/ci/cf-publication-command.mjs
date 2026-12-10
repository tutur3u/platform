import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
export const VERSION_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu;
const UUID = VERSION_ID.source.slice(1, -1);
const SGR = '(?:\\x1b\\[[0-9;]*m)*';
const label = `${SGR}(?:(?:Worker|Current) )?Version ID:${SGR}[ \\t]+(${UUID})`;
const plainReceipt = new RegExp(`^${label}[ \\t]*\\r?$`, 'gimu');
const framedReceipt = new RegExp(
  `^${SGR}│${SGR}[ \\t]+${label}[ \\t]*\\r?$`,
  'gimu'
);

function assertUniqueJsonKeys(node) {
  if (node.type === 'ObjectExpression') {
    const keys = new Set();
    for (const property of node.properties) {
      const key = property.key.value;
      assert.ok(!keys.has(key), 'Repeated field in cf JSON receipt');
      keys.add(key);
      assertUniqueJsonKeys(property.value);
    }
  } else if (node.type === 'ArrayExpression') {
    for (const item of node.elements) assertUniqueJsonKeys(item);
  }
}

function structuredIds(output) {
  if (!/^[ \t]*\{/mu.test(output)) return [];
  const json = JSON.parse(output);
  const { parseExpressionAt } = require('acorn');
  // JSON.parse validates the receipt grammar, then Acorn preserves repeated keys.
  assertUniqueJsonKeys(parseExpressionAt(output, 0, { ecmaVersion: 'latest' }));
  return [
    json.version_id,
    json.id,
    json.result?.id,
    json.result?.version_id,
  ].filter((id) => typeof id === 'string' && VERSION_ID.test(id));
}

export function parseCfVersionId(output, diagnostics = '') {
  try {
    const ids = [String(output), String(diagnostics)].flatMap((stream) => [
      ...structuredIds(stream),
      ...[...stream.matchAll(plainReceipt)].map((match) => match[1]),
      ...[...stream.matchAll(framedReceipt)].map((match) => match[1]),
    ]);
    return ids.length === 1 ? ids[0] : undefined;
  } catch {
    return undefined;
  }
}

export function cfVersionListArgs(worker) {
  assert.match(worker ?? '', /^[a-z0-9_-]+$/iu, 'Expected a Worker name');
  return [
    'workers',
    'versions',
    'list',
    '--worker',
    worker,
    '--per-page',
    '20',
  ];
}

export function confirmCfVersion(versionId, list) {
  assert.match(
    versionId ?? '',
    VERSION_ID,
    'cf returned no version id or conflicting receipts'
  );
  for (let attempt = 1; attempt <= 3; attempt++) {
    const response = JSON.parse(String(list()));
    const versions = Array.isArray(response) ? response : response?.items;
    assert.ok(
      Array.isArray(versions),
      'Cloudflare returned no Worker versions list'
    );
    const matches = versions.filter(
      (version) => version.id === versionId
    ).length;
    if (matches === 1) return versionId;
    assert.equal(matches, 0, 'Cloudflare returned duplicate Worker versions');
    if (attempt < 3)
      Atomics.wait(
        new Int32Array(new SharedArrayBuffer(4)),
        0,
        0,
        attempt * 1000
      );
  }
  throw new Error(
    'Cloudflare did not list the reported version for the Worker'
  );
}

export function captureCfPublication(command, args, options) {
  for (const flag of ['--message', '--worker', '--tag']) {
    const at = args.indexOf(flag);
    if (at < 0) continue;
    const value = args[at + 1];
    assert.ok(
      typeof value === 'string' && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(value),
      'Cloudflare publication arguments must be single-line text'
    );
  }

  const result = spawnSync(command, args, { ...options, encoding: 'utf8' });
  if (result.status !== 0 || result.error) {
    throw Object.assign(
      result.error ?? new Error('Cloudflare publication command failed'),
      {
        status: result.status,
        signal: result.signal,
        stdout: result.stdout,
        stderr: result.stderr,
      }
    );
  }
  const versionId = parseCfVersionId(result.stdout, result.stderr);
  assert.match(
    versionId ?? '',
    VERSION_ID,
    'cf returned no version id or conflicting receipts'
  );
  return JSON.stringify({ version_id: versionId });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [, , cli, worker, ...args] = process.argv;
  assert.deepEqual(args.slice(0, 4), [
    'workers',
    'versions',
    'create',
    '--prebuilt',
  ]);
  const options = {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 60_000,
  };
  const receipt = captureCfPublication(cli, args, options);
  confirmCfVersion(parseCfVersionId(receipt), () =>
    execFileSync(cli, cfVersionListArgs(worker), options)
  );
  console.log(receipt);
}
