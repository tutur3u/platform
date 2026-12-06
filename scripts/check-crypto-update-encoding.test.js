const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  ALLOWLIST,
  applyAllowlist,
  scanRepository,
} = require('./check-crypto-update-encoding.js');
const {
  unsafeCipherUpdates,
} = require('./check-crypto-update-encoding/analyze.js');

const IMPORT =
  "import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';";
const flagged = (lines, file = 'source.ts') =>
  unsafeCipherUpdates([IMPORT, ...lines].join('\n'), file).map(
    ({ argument }) => argument
  );

test('flags strings and unproven values passed without an encoding', () => {
  assert.deepEqual(
    flagged([
      'function seal(id: string, loose, entry: { body: string }) {',
      "  const cipher = createCipheriv('aes-256-gcm', key, iv);",
      '  cipher.update(id);',
      '  cipher.update(loose);',
      '  cipher.update(entry.body);',
      '  cipher.update(JSON.stringify(entry));',
      "  cipher.update('literal');",
      '  cipher.update(`template ${id}`);',
      '  cipher.update(String(loose), undefined);',
      '  cipher?.update(Buffer.from(id).toString());',
      '}',
    ]),
    [
      'id',
      'loose',
      'entry.body',
      'JSON.stringify(entry)',
      "'literal'",
      '`template ${id}`',
      'String(loose)',
      'Buffer.from(id).toString()',
    ]
  );
});

test('follows decipher, chained, aliased and later-assigned ciphers', () => {
  assert.deepEqual(
    flagged([
      "import { createCipheriv as seal } from 'crypto';",
      "createCipheriv('a', k, v).update('one');",
      "createDecipheriv('a', k, v).setAAD(aad).update('two');",
      "seal('a', k, v).update('three');",
      "nodeCrypto.createCipheriv('a', k, v).update('four');",
      'let later;',
      "later = createCipheriv('a', k, v);",
      "later.update('five');",
      "function typed(cipher: CipherGCM) { cipher.update('six'); }",
    ]),
    ["'one'", "'two'", "'three'", "'four'", "'five'", "'six'"]
  );
});

test('flags a Buffer name that a closer string shadows or reassigns', () => {
  assert.deepEqual(
    flagged([
      "const cipher = createCipheriv('a', k, v);",
      "const data = Buffer.from('x');",
      'function inner(data: string) { cipher.update(data); }',
      "let mixed = Buffer.from('x');",
      "mixed = 'y';",
      'cipher.update(mixed);',
    ]),
    ['data', 'mixed']
  );
});

test('allows binary input and explicit encodings', () => {
  assert.deepEqual(
    flagged([
      'function parts(value) {',
      "  return { body: Buffer.from(value, 'base64') };",
      '}',
      'function seal(plain: Buffer, raw: Uint8Array, text: string) {',
      "  const cipher = createCipheriv('a', k, v);",
      "  cipher.update(Buffer.from(text, 'utf8'));",
      "  cipher.update(text, 'utf8');",
      '  cipher.update(plain);',
      '  cipher.update(raw);',
      '  cipher.update(raw.subarray(0, 4));',
      '  cipher.update(randomBytes(16));',
      '  cipher.update(new TextEncoder().encode(text));',
      "  const [, tag] = text.split('.').map((part) => Buffer.from(part));",
      '  cipher.update(tag);',
      '  const { body } = parts(text);',
      '  cipher.update(body);',
      '}',
    ]),
    []
  );
});

test('ignores update() on hashes and unrelated objects', () => {
  assert.deepEqual(
    flagged([
      "createHmac('sha256', secret).update('purpose').digest();",
      "table.update('row');",
    ]),
    []
  );
});

test('parses JavaScript and JSX sources', () => {
  assert.deepEqual(
    flagged(
      [
        'const view = <p />;',
        "createCipheriv('a', k, v).update(view.props.id);",
      ],
      'source.jsx'
    ),
    ['view.props.id']
  );
});

test('an allowlist entry exempts one call and reports itself when unused', () => {
  const entry = { file: 'a.ts', argument: 'x', issue: 'task' };
  const call = { file: 'a.ts', line: 1, argument: 'x' };
  assert.deepEqual(
    applyAllowlist([call, { ...call, line: 2 }], [entry]).violations,
    [{ ...call, line: 2 }]
  );
  assert.deepEqual(applyAllowlist([], [entry]).stale, [entry]);
});

test('apps and packages pass with only the tracked Mail exemption', () => {
  assert.deepEqual(
    ALLOWLIST.map(({ file, issue }) => [file, issue.split(' ')[0]]),
    [['apps/mail/src/lib/mail/connected/crypto.ts', 'GH-890']]
  );
  assert.deepEqual(applyAllowlist(scanRepository()), {
    violations: [],
    stale: [],
  });
});
