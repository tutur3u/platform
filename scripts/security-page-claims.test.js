const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { test } = require('node:test');

const root = resolve(__dirname, '..');

/**
 * The public pages name only a security control that the code, a setting or a
 * published document can show. These claims had no such proof. To bring one
 * back, publish the proof first and change this test with it.
 */
const EVERYWHERE =
  /bank-grade|cấp ngân hàng|enterprise-grade (?:security|encryption)|bảo mật cấp doanh nghiệp|penetration test|kiểm thử xâm nhập|security audits|industry-leading security|state-of-the-art encryption|geo-redundant|dự phòng theo địa lý|(?:everything|all sensitive data) is encrypted|mọi thứ được mã ho[áa]|bug bounty program|keys are rotated/iu;

/** On the security pages, the shorter forms are claims as well. */
const ON_SECURITY_PAGES =
  /at rest|khi lưu trữ|(?:key|regular) rotation|\brotated\b|redundan|24\/7|24 hours|24 giờ|layered|every layer|industry-|\baudits\b|bug bounty|\breward/iu;

const tracked = (...patterns) =>
  execFileSync('git', ['ls-files', '-z', '--', ...patterns], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  })
    .split('\0')
    .filter((file) => file && !file.includes('.test.'));

const read = (file) => readFileSync(resolve(root, file), 'utf8');

function* strings(value, path = '') {
  if (typeof value === 'string') yield [path, value];
  else if (value && typeof value === 'object')
    for (const [key, child] of Object.entries(value))
      yield* strings(child, path ? `${path}.${key}` : key);
}

const securityText = (key) =>
  /^(?:security-policy|bug-bounty|marketingSeo\.security\w*)\./u.test(key);

const claimIn = (text, onSecurityPage) =>
  EVERYWHERE.exec(text)?.[0] ??
  (onSecurityPage ? ON_SECURITY_PAGES.exec(text)?.[0] : undefined);

const claimsInCode = (files, onSecurityPage) =>
  files.flatMap((file) => {
    // Formatting may break a sentence over two lines.
    const claim = claimIn(read(file).replace(/\s+/gu, ' '), onSecurityPage);
    return claim ? [`${file}: ${claim}`] : [];
  });

test('the patterns catch the removed claims and keep the proven ones', () => {
  for (const claim of [
    'Regular security audits',
    'Continuous assessment and penetration testing',
    'Everything is encrypted at rest and reachable only by you.',
    'Mã hóa cấp ngân hàng, phân quyền chi tiết',
    'Enterprise-Grade Security',
    'Keys are rotated on a schedule',
  ])
    assert.ok(claimIn(claim, false), claim);
  for (const claim of [
    'Encryption in transit and at rest',
    'We acknowledge reports within 24 hours.',
    'Trong vòng 24 giờ',
    'Cloud infrastructure with layered protection.',
    'An open programme rewarding researchers',
    'Bug bounty hall of fame',
  ])
    assert.ok(claimIn(claim, true), claim);
  for (const proven of [
    'Encryption in transit',
    'Role-based access control, with multi-factor authentication available for your account.',
    'We acknowledge reports within 3 business days.',
    'Security hall of fame',
  ])
    assert.equal(claimIn(proven, true), undefined, proven);
});

test('the security pages name only controls with proof', () => {
  const files = tracked(
    'apps/marketing/src/app/*/(marketing)/security/*.tsx',
    'apps/web/src/app/*/(marketing)/security/*.tsx',
    'apps/tanstack-web/src/routes/$locale/security*.tsx'
  );
  for (const file of [
    'apps/marketing/src/app/[locale]/(marketing)/security/components/defence-grid.tsx',
    'apps/web/src/app/[locale]/(marketing)/security/components/defence-rings.tsx',
    'apps/tanstack-web/src/routes/$locale/security.tsx',
    'apps/tanstack-web/src/routes/$locale/security/policy.tsx',
  ])
    assert.ok(files.includes(file), file);
  // The address of the hall of fame keeps its old name.
  const claims = files.flatMap((file) => {
    const claim = claimIn(read(file).replace(/\s+/gu, ' '), true);
    return claim ? [`${file}: ${claim}`] : [];
  });
  assert.deepEqual(claims, []);
});

test('the other public pages do not repeat a removed claim', () => {
  const files = tracked(
    'apps/marketing/src/app/*.tsx',
    'apps/web/src/app/*/(marketing)/*.tsx',
    'apps/nova/src/app/*/(marketing)/*.tsx',
    'apps/tanstack-web/src/routes/*.tsx',
    'apps/tanstack-web/src/components/landing/*.ts'
  );
  for (const file of [
    'apps/nova/src/app/[locale]/(marketing)/ai-features.tsx',
    'apps/tanstack-web/src/routes/$locale/products/finance.tsx',
    'apps/tanstack-web/src/components/landing/landing-content-vi.ts',
  ])
    assert.ok(files.includes(file), file);
  assert.deepEqual(claimsInCode(files, false), []);
});

test('no message catalog repeats a removed claim, in either language', () => {
  const catalogs = tracked(
    'apps/*/messages/*.json',
    'apps/*/src/messages/*.json',
    'packages/*/messages/*.json'
  );
  assert.ok(catalogs.includes('apps/workspace/messages/vi.json'));
  const claims = catalogs.flatMap((file) =>
    [...strings(JSON.parse(read(file)))].flatMap(([key, text]) => {
      const claim = claimIn(text, securityText(key));
      return claim ? [`${file} ${key}: ${claim}`] : [];
    })
  );
  assert.deepEqual(claims, []);
});

test('the security pages give the reply time of the published policy', () => {
  assert.match(read('SECURITY.md'), /within 3 business days/u);
  for (const file of [
    'apps/marketing/src/app/[locale]/(marketing)/security/components/disclosure-section.tsx',
    'apps/web/src/app/[locale]/(marketing)/security/components/disclosure-section.tsx',
    'apps/tanstack-web/src/routes/$locale/security.tsx',
    'apps/tanstack-web/src/routes/$locale/security/policy.tsx',
  ])
    assert.match(read(file), /within 3 business days/iu, file);
});

test('Drive and the product brief name only what is there', () => {
  // Drive keeps an internal access log that customers cannot see.
  assert.doesNotMatch(
    read('apps/tanstack-web/src/routes/$locale/products/drive.tsx'),
    /audit/iu
  );
  assert.doesNotMatch(
    read('conductor/product.md'),
    /end-to-end encryption|enterprise-grade security/iu
  );
});
