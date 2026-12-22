const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { test } = require('node:test');

const root = resolve(__dirname, '..');

/**
 * Copy people can read: page source, message catalogs, emails and store
 * listings. Catalogs count even where no page uses a key, because the same
 * text is copied from app to app.
 */
const COPY = [
  'apps/*/src/*.ts',
  'apps/*/src/*.tsx',
  'apps/*/messages/*.json',
  'apps/*/src/*messages/*.json',
  'packages/transactional/emails/*',
  'apps/mobile/store/metadata/*.json',
];

/** Not claims: legal texts name the laws they follow, and the rest is code. */
const NOT_COPY =
  /(?:\.test\.|\/__tests__\/|\/legal\/|\/privacy-consent-region\.ts$|^apps\/lumen\/app\/src\/retrieval\/fixtures\.ts$|\.(?:png|jpe?g)$)/u;

const CLAIM =
  /\bHIPAA\b|\bPCI[ -]?DSS\b|\bFERPA\b|\bGDPR\b|\bSOC ?2\b|\bISO[ /]?(?:IEC )?27001\b|\b(?:fully|stay|is|are) compliant\b|ensur(?:e|ing) (?:perfect )?compliance|(?:regulatory|safety) compliance|compliance (?:with|standards|requirements|controls)|(?:privacy|data protection) regulations/iu;

test('the pattern catches the claims that were removed', () => {
  for (const claim of [
    'Is the system HIPAA compliant?',
    'We comply with PCI DSS standards',
    'tuân thủ các yêu cầu của FERPA và GDPR',
    'Stay compliant with regulatory requirements automatically.',
    'Ensure workplace safety and regulatory compliance.',
    'comply with global privacy regulations',
    'designed to meet educational standards and compliance requirements',
  ])
    assert.match(claim, CLAIM);
  assert.doesNotMatch('Track compliance training to completion', CLAIM);
});

test('public copy claims no legal compliance or certification', () => {
  const files = execFileSync('git', ['ls-files', '-z', '--', ...COPY], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
    .split('\0')
    .filter((file) => file && !NOT_COPY.test(file));
  for (const catalog of [
    'apps/web/messages/vi.json',
    'apps/tanstack-web/src/messages/en.json',
  ])
    assert.ok(files.includes(catalog), `${catalog} is not checked`);

  const claims = files.flatMap((file) =>
    readFileSync(resolve(root, file), 'utf8')
      .split('\n')
      .flatMap((line, index) => {
        const claim = CLAIM.exec(line)?.[0];
        return claim ? [`${file}:${index + 1}: ${claim}`] : [];
      })
  );
  assert.deepEqual(
    claims,
    [],
    'Say what the product does. Claim compliance only with a document that proves it.'
  );
});
