import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { constants as fsConstants } from 'node:fs';
import {
  parseJsonc,
  readRegularReceiptFile,
  REDIRECT_CONFIG,
  REDIRECT_LIVE_PREIMAGE,
} from './active-app-mounts.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const repoPin = JSON.parse(readFileSync(REDIRECT_LIVE_PREIMAGE, 'utf8'));

function setupFixture(t, prefix, { copyConfig = true, initGit = false } = {}) {
  const fixture = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(fixture, { recursive: true, force: true }));
  const files = [
    'scripts/active-app-mounts.mjs',
    'scripts/apex-migration.mjs',
    'packages/utils/src/app-mounts.ts',
    'packages/utils/src/legacy-redirect-defaults.mjs',
    ...(copyConfig ? [relative(root, REDIRECT_CONFIG)] : []),
  ];
  for (const path of files) {
    mkdirSync(dirname(join(fixture, path)), { recursive: true });
    cpSync(join(root, path), join(fixture, path));
  }
  let headSha = null;
  if (initGit) {
    execFileSync('git', ['init', '-q'], { cwd: fixture });
    execFileSync(
      'git',
      [
        '-c',
        'user.name=test',
        '-c',
        'user.email=test@example.com',
        'commit',
        '--allow-empty',
        '-q',
        '-m',
        'fixture base',
      ],
      { cwd: fixture }
    );
    headSha = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: fixture,
      encoding: 'utf8',
    }).trim();
  }
  return { fixture, headSha };
}

function writePreimage(fixture, reviewedAdditions, pinOverrides = {}) {
  const pinPath = join(fixture, 'apps/gateway/redirect-live-preimage.json');
  mkdirSync(dirname(pinPath), { recursive: true });
  writeFileSync(
    pinPath,
    JSON.stringify({
      ...repoPin,
      ...pinOverrides,
      vars: {
        ...repoPin.vars,
        ...(pinOverrides.vars ?? {}),
      },
      services: pinOverrides.services ?? repoPin.services,
      reviewedAdditions: {
        reason: 'Test fixture reviewed additions.',
        ...reviewedAdditions,
      },
    })
  );
}

function writeQaReceipt(fixture, id, receipt) {
  const receiptPath = join(fixture, `apps/gateway/redirect-qa/${id}.json`);
  mkdirSync(dirname(receiptPath), { recursive: true });
  const raw = JSON.stringify(receipt, null, 2);
  writeFileSync(receiptPath, raw);
  return createHash('sha256').update(raw).digest('hex');
}

function runRender(fixture, extraArgs = []) {
  return spawnSync(
    process.execPath,
    ['scripts/active-app-mounts.mjs', '--render-redirect', ...extraArgs],
    { cwd: fixture, encoding: 'utf8' }
  );
}

test('redirect rendering refuses --no-preimage-check bypass flag', (t) => {
  const { fixture } = setupFixture(t, 'redirect-no-bypass-');
  writePreimage(fixture, { apps: [], vars: {}, services: [] });
  const bypassed = runRender(fixture, ['--no-preimage-check']);
  assert.equal(bypassed.status, 1);
  assert.match(bypassed.stderr, /--no-preimage-check is not allowed/u);
});

test('redirect rendering refuses QA promotion bypass via direct committed allowlist edits', (t) => {
  const { fixture } = setupFixture(t, 'redirect-committed-bypass-');
  const configPath = join(fixture, relative(root, REDIRECT_CONFIG));
  const config = parseJsonc(readFileSync(configPath, 'utf8'));
  // Attack: add pay directly to committed allowlist at 301 with matching reviewed pin
  // and omit QA promotion evidence.
  config.vars.SUBDOMAIN_REDIRECT_APPS = `${config.vars.SUBDOMAIN_REDIRECT_APPS},pay`;
  config.vars.PAY_LEGACY_REDIRECT_STATUS = '301';
  config.services.push({ binding: 'APP_PAY', service: 'tuturuuu-pay' });
  writeFileSync(configPath, JSON.stringify(config));
  writePreimage(fixture, {
    apps: ['pay'],
    vars: { PAY_LEGACY_REDIRECT_STATUS: '301' },
    services: [{ binding: 'APP_PAY', service: 'tuturuuu-pay' }],
  });

  // Without redirect-apps/pay.json at all, committed 301 must fail closed.
  const withoutDecl = runRender(fixture);
  assert.equal(withoutDecl.status, 1);
  assert.match(
    withoutDecl.stderr,
    /Promotion of pay to 301 requires a verifiable QA promotion record/u
  );

  // With redirect-apps/pay.json declaring status 301 but omitting promotion, must fail closed.
  const payDecl = join(fixture, 'apps/gateway/redirect-apps/pay.json');
  mkdirSync(dirname(payDecl), { recursive: true });
  writeFileSync(
    payDecl,
    JSON.stringify({ service: 'tuturuuu-pay', status: '301' })
  );
  const withoutPromotion = runRender(fixture);
  assert.equal(withoutPromotion.status, 1);
  assert.match(
    withoutPromotion.stderr,
    /Missing promotion\.qaEvidenceId for 301 status/u
  );

  // Even omitting status for a non-strict app whose default is 301 (e.g. rewise) must fail closed.
  rmSync(payDecl);
  const baseCfg = parseJsonc(
    readFileSync(join(root, relative(root, REDIRECT_CONFIG)), 'utf8')
  );
  baseCfg.vars.SUBDOMAIN_REDIRECT_APPS = `${baseCfg.vars.SUBDOMAIN_REDIRECT_APPS},rewise`;
  baseCfg.services.push({ binding: 'APP_REWISE', service: 'tuturuuu-rewise' });
  writeFileSync(configPath, JSON.stringify(baseCfg));
  writePreimage(fixture, {
    apps: ['rewise'],
    vars: {},
    services: [{ binding: 'APP_REWISE', service: 'tuturuuu-rewise' }],
  });
  const implicit301 = runRender(fixture);
  assert.equal(implicit301.status, 1);
  assert.match(
    implicit301.stderr,
    /Promotion of rewise to 301 requires a verifiable QA promotion record/u
  );
});

test('redirect rendering refuses a live host with no service binding', (t) => {
  const { fixture } = setupFixture(t, 'redirect-binding-', {
    copyConfig: false,
  });
  const configPath = relative(root, REDIRECT_CONFIG);
  mkdirSync(dirname(join(fixture, configPath)), { recursive: true });
  const config = parseJsonc(readFileSync(join(root, configPath), 'utf8'));
  config.services = config.services.filter(
    ({ binding }) => binding !== 'APP_LEARN'
  );
  writeFileSync(join(fixture, configPath), JSON.stringify(config));
  writePreimage(fixture, { apps: [], vars: {}, services: [] });
  const fragment = 'apps/gateway/redirect-apps/learn.json';
  mkdirSync(dirname(join(fixture, fragment)), { recursive: true });
  writeFileSync(join(fixture, fragment), '{}');

  const invalid = runRender(fixture);
  assert.equal(invalid.status, 1, invalid.stderr);
  assert.match(invalid.stderr, /Missing APP_LEARN legacy redirect binding/u);

  writeFileSync(
    join(fixture, fragment),
    JSON.stringify({ service: 'tuturuuu-learn' })
  );
  const valid = runRender(fixture);
  assert.equal(valid.status, 0, valid.stderr);
  const output = JSON.parse(valid.stdout);
  assert.ok(output.vars.SUBDOMAIN_REDIRECT_APPS.split(',').includes('learn'));
  assert.ok(
    output.services.some(
      ({ binding, service }) =>
        binding === 'APP_LEARN' && service === 'tuturuuu-learn'
    )
  );
});

test('redirect rendering enforces 307 canary, verifiable bound QA receipts and rejects symlinks', (t) => {
  const { fixture, headSha } = setupFixture(t, 'redirect-status-', {
    initGit: true,
  });
  const fragment = join(fixture, 'apps/gateway/redirect-apps/chat.json');
  mkdirSync(dirname(fragment), { recursive: true });
  const render = (declaration, expectedStatus = '307') => {
    writeFileSync(fragment, JSON.stringify(declaration));
    writePreimage(fixture, {
      apps: ['chat'],
      vars: { CHAT_LEGACY_REDIRECT_STATUS: expectedStatus },
      services: [{ binding: 'APP_CHAT', service: 'tuturuuu-chat' }],
    });
    return runRender(fixture);
  };

  const canary = render({ service: 'tuturuuu-chat', status: '307' }, '307');
  assert.equal(canary.status, 0, canary.stderr);
  const output = JSON.parse(canary.stdout);
  assert.ok(output.vars.SUBDOMAIN_REDIRECT_APPS.split(',').includes('chat'));
  assert.equal(output.vars.CHAT_LEGACY_REDIRECT_STATUS, '307');
  assert.deepEqual(
    output.services.filter(({ binding }) => binding === 'APP_CHAT'),
    [{ service: 'tuturuuu-chat', binding: 'APP_CHAT' }]
  );

  // New declarations cannot omit status or jump to 301 without verifiable QA evidence.
  const omitted = render({ service: 'tuturuuu-chat' }, '301');
  assert.equal(omitted.status, 1);
  assert.match(omitted.stderr, /Missing status in .*chat\.json/u);

  const unverifiedPermanent = render(
    { service: 'tuturuuu-chat', status: '301' },
    '301'
  );
  assert.equal(unverifiedPermanent.status, 1);
  assert.match(
    unverifiedPermanent.stderr,
    /Missing promotion\.qaEvidenceId for 301 status/u
  );

  // Arbitrary short strings like "abc" must fail strict QA evidence id validation.
  const weakId = render(
    {
      service: 'tuturuuu-chat',
      status: '301',
      promotion: {
        qaEvidenceId: 'abc',
        evidenceSha256: '0'.repeat(64),
        reviewedHead: headSha,
      },
    },
    '301'
  );
  assert.equal(weakId.status, 1);
  assert.match(weakId.stderr, /Invalid promotion\.qaEvidenceId/u);

  const missingSha = render(
    {
      service: 'tuturuuu-chat',
      status: '301',
      promotion: { qaEvidenceId: 'QA-EXAMPLE-001', reviewedHead: headSha },
    },
    '301'
  );
  assert.equal(missingSha.status, 1);
  assert.match(missingSha.stderr, /Invalid promotion\.evidenceSha256/u);

  // Missing reviewedHead must fail closed (unbounded QA receipts are forbidden).
  const missingHead = render(
    {
      service: 'tuturuuu-chat',
      status: '301',
      promotion: {
        qaEvidenceId: 'QA-EXAMPLE-001',
        evidenceSha256: 'a'.repeat(64),
      },
    },
    '301'
  );
  assert.equal(missingHead.status, 1);
  assert.match(
    missingHead.stderr,
    /Missing or invalid promotion\.reviewedHead/u
  );

  const missingReceipt = render(
    {
      service: 'tuturuuu-chat',
      status: '301',
      promotion: {
        qaEvidenceId: 'QA-EXAMPLE-001',
        evidenceSha256: 'a'.repeat(64),
        reviewedHead: headSha,
      },
    },
    '301'
  );
  assert.equal(missingReceipt.status, 1);
  assert.match(
    missingReceipt.stderr,
    /Missing QA evidence receipt apps\/gateway\/redirect-qa\/QA-EXAMPLE-001\.json/u
  );

  const receiptSha = writeQaReceipt(fixture, 'QA-EXAMPLE-001', {
    id: 'QA-EXAMPLE-001',
    app: 'chat',
    status: '301',
    verdict: 'pass',
    reviewedHead: headSha,
  });

  // Wrong SHA-256 fails closed.
  const wrongSha = render(
    {
      service: 'tuturuuu-chat',
      status: '301',
      promotion: {
        qaEvidenceId: 'QA-EXAMPLE-001',
        evidenceSha256: 'b'.repeat(64),
        reviewedHead: headSha,
      },
    },
    '301'
  );
  assert.equal(wrongSha.status, 1);
  assert.match(wrongSha.stderr, /QA evidence receipt SHA-256 mismatch/u);

  // Receipt for another app cannot promote chat.
  const otherAppSha = writeQaReceipt(fixture, 'QA-EXAMPLE-002', {
    id: 'QA-EXAMPLE-002',
    app: 'pay',
    status: '301',
    verdict: 'pass',
    reviewedHead: headSha,
  });
  const wrongApp = render(
    {
      service: 'tuturuuu-chat',
      status: '301',
      promotion: {
        qaEvidenceId: 'QA-EXAMPLE-002',
        evidenceSha256: otherAppSha,
        reviewedHead: headSha,
      },
    },
    '301'
  );
  assert.equal(wrongApp.status, 1);
  assert.match(wrongApp.stderr, /QA evidence receipt app mismatch/u);

  // Failing QA receipt cannot promote.
  const failReceiptSha = writeQaReceipt(fixture, 'QA-EXAMPLE-003', {
    id: 'QA-EXAMPLE-003',
    app: 'chat',
    status: '301',
    verdict: 'fail',
    reviewedHead: headSha,
  });
  const failedVerdict = render(
    {
      service: 'tuturuuu-chat',
      status: '301',
      promotion: {
        qaEvidenceId: 'QA-EXAMPLE-003',
        evidenceSha256: failReceiptSha,
        reviewedHead: headSha,
      },
    },
    '301'
  );
  assert.equal(failedVerdict.status, 1);
  assert.match(
    failedVerdict.stderr,
    /QA evidence receipt did not approve 301 promotion/u
  );

  // Mismatched reviewedHead fails closed.
  const wrongHead = render(
    {
      service: 'tuturuuu-chat',
      status: '301',
      promotion: {
        qaEvidenceId: 'QA-EXAMPLE-001',
        evidenceSha256: receiptSha,
        reviewedHead: '1'.repeat(40),
      },
    },
    '301'
  );
  assert.equal(wrongHead.status, 1);
  assert.match(wrongHead.stderr, /QA evidence receipt reviewedHead mismatch/u);

  // Fabricated non-existent SHA fails git cat-file check.
  const fakeHead = '1'.repeat(40);
  const fakeHeadSha = writeQaReceipt(fixture, 'QA-EXAMPLE-004', {
    id: 'QA-EXAMPLE-004',
    app: 'chat',
    status: '301',
    verdict: 'pass',
    reviewedHead: fakeHead,
  });
  const missingObj = render(
    {
      service: 'tuturuuu-chat',
      status: '301',
      promotion: {
        qaEvidenceId: 'QA-EXAMPLE-004',
        evidenceSha256: fakeHeadSha,
        reviewedHead: fakeHead,
      },
    },
    '301'
  );
  assert.equal(missingObj.status, 1);
  assert.match(missingObj.stderr, /is not a valid commit in this repository/u);

  // Real commit on an unrelated branch (not an ancestor of HEAD) fails ancestry check.
  execFileSync('git', ['checkout', '--orphan', 'unrelated-branch', '-q'], {
    cwd: fixture,
  });
  execFileSync(
    'git',
    [
      '-c',
      'user.name=test',
      '-c',
      'user.email=test@example.com',
      'commit',
      '--allow-empty',
      '-q',
      '-m',
      'unrelated',
    ],
    { cwd: fixture }
  );
  const unrelatedSha = execFileSync('git', ['rev-parse', 'HEAD'], {
    cwd: fixture,
    encoding: 'utf8',
  }).trim();
  execFileSync('git', ['checkout', '-q', headSha], { cwd: fixture });
  const unrelatedReceiptSha = writeQaReceipt(fixture, 'QA-EXAMPLE-006', {
    id: 'QA-EXAMPLE-006',
    app: 'chat',
    status: '301',
    verdict: 'pass',
    reviewedHead: unrelatedSha,
  });
  const nonAncestor = render(
    {
      service: 'tuturuuu-chat',
      status: '301',
      promotion: {
        qaEvidenceId: 'QA-EXAMPLE-006',
        evidenceSha256: unrelatedReceiptSha,
        reviewedHead: unrelatedSha,
      },
    },
    '301'
  );
  assert.equal(nonAncestor.status, 1);
  assert.match(nonAncestor.stderr, /is not an ancestor of HEAD/u);

  // Symlink pointing to an external matching JSON file must fail closed.
  const externalDir = mkdtempSync(join(tmpdir(), 'redirect-ext-qa-'));
  t.after(() => rmSync(externalDir, { recursive: true, force: true }));
  const externalReceipt = join(externalDir, 'external.json');
  const externalBody = JSON.stringify({
    id: 'QA-EXAMPLE-005',
    app: 'chat',
    status: '301',
    verdict: 'pass',
    reviewedHead: headSha,
  });
  writeFileSync(externalReceipt, externalBody);
  const externalSha = createHash('sha256').update(externalBody).digest('hex');
  symlinkSync(
    externalReceipt,
    join(fixture, 'apps/gateway/redirect-qa/QA-EXAMPLE-005.json')
  );
  const symlinked = render(
    {
      service: 'tuturuuu-chat',
      status: '301',
      promotion: {
        qaEvidenceId: 'QA-EXAMPLE-005',
        evidenceSha256: externalSha,
        reviewedHead: headSha,
      },
    },
    '301'
  );
  assert.equal(symlinked.status, 1);
  assert.match(symlinked.stderr, /symlinks are forbidden/u);

  // Canary 307 cannot carry a promotion record.
  const canaryWithPromotion = render(
    {
      service: 'tuturuuu-chat',
      status: '307',
      promotion: {
        qaEvidenceId: 'QA-EXAMPLE-001',
        evidenceSha256: receiptSha,
        reviewedHead: headSha,
      },
    },
    '307'
  );
  assert.equal(canaryWithPromotion.status, 1);
  assert.match(
    canaryWithPromotion.stderr,
    /Unexpected promotion record for 307 status/u
  );

  // Valid verifiable receipt + matching SHA-256 + ancestor reviewedHead promotes to 301.
  const promoted = render(
    {
      service: 'tuturuuu-chat',
      status: '301',
      promotion: {
        qaEvidenceId: 'QA-EXAMPLE-001',
        evidenceSha256: receiptSha,
        reviewedHead: headSha,
      },
    },
    '301'
  );
  assert.equal(promoted.status, 0, promoted.stderr);
  assert.equal(
    JSON.parse(promoted.stdout).vars.CHAT_LEGACY_REDIRECT_STATUS,
    '301'
  );

  const invalid = render({ service: 'tuturuuu-chat', status: '302' }, '307');
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /Invalid legacy redirect status/u);
});

test('redirect rendering refuses a declaration that rebinds a serving app', (t) => {
  const { fixture } = setupFixture(t, 'redirect-rebind-');
  writePreimage(fixture, { apps: [], vars: {}, services: [] });
  const fragment = join(fixture, 'apps/gateway/redirect-apps/learn.json');
  mkdirSync(dirname(fragment), { recursive: true });
  const render = (declaration) => {
    writeFileSync(fragment, JSON.stringify(declaration));
    return runRender(fixture);
  };

  const same = render({ service: 'tuturuuu-learn' });
  assert.equal(same.status, 0, same.stderr);
  const output = JSON.parse(same.stdout);
  assert.deepEqual(
    output.services.filter(({ binding }) => binding === 'APP_LEARN'),
    [{ binding: 'APP_LEARN', service: 'tuturuuu-learn' }]
  );
  assert.equal(
    output.vars.SUBDOMAIN_REDIRECT_APPS.split(',').filter(
      (app) => app === 'learn'
    ).length,
    1
  );

  const other = render({ service: 'tuturuuu-other' });
  assert.equal(other.status, 1);
  assert.match(other.stderr, /Conflicting APP_LEARN legacy redirect binding/u);

  // Learn serves at the Worker's 301 default; a declaration cannot move it.
  const demoted = render({ service: 'tuturuuu-learn', status: '307' });
  assert.equal(demoted.status, 1);
  assert.match(demoted.stderr, /Conflicting LEARN_LEGACY_REDIRECT_STATUS/u);
  const explicit = render({ service: 'tuturuuu-learn', status: '301' });
  assert.equal(explicit.status, 0, explicit.stderr);
  assert.equal(
    JSON.parse(explicit.stdout).vars.LEARN_LEGACY_REDIRECT_STATUS,
    undefined
  );

  // A committed status variable wins over a new host's declaration.
  const configPath = join(fixture, relative(root, REDIRECT_CONFIG));
  const config = parseJsonc(readFileSync(configPath, 'utf8'));
  config.vars.CHAT_LEGACY_REDIRECT_STATUS = '301';
  writeFileSync(configPath, JSON.stringify(config));
  const chat = join(fixture, 'apps/gateway/redirect-apps/chat.json');
  writeFileSync(
    chat,
    JSON.stringify({ service: 'tuturuuu-chat', status: '307' })
  );
  const conflict = runRender(fixture);
  assert.equal(conflict.status, 1);
  assert.match(conflict.stderr, /Conflicting CHAT_LEGACY_REDIRECT_STATUS/u);
});

test('redirect rendering refuses stale status vars, orphan vars, extra keys and unregistered files', (t) => {
  const { fixture, headSha } = setupFixture(t, 'redirect-stale-', {
    initGit: true,
  });
  const configPath = join(fixture, relative(root, REDIRECT_CONFIG));
  const baseConfig = parseJsonc(readFileSync(configPath, 'utf8'));

  // Explicit 301 on a new declared app with bound verifiable QA receipt succeeds.
  const chatPath = join(fixture, 'apps/gateway/redirect-apps/chat.json');
  mkdirSync(dirname(chatPath), { recursive: true });
  const receiptSha = writeQaReceipt(fixture, 'QA-EXAMPLE-001', {
    id: 'QA-EXAMPLE-001',
    app: 'chat',
    status: '301',
    verdict: 'pass',
    reviewedHead: headSha,
  });
  writeFileSync(
    chatPath,
    JSON.stringify({
      service: 'tuturuuu-chat',
      status: '301',
      promotion: {
        qaEvidenceId: 'QA-EXAMPLE-001',
        evidenceSha256: receiptSha,
        reviewedHead: headSha,
      },
    })
  );
  writePreimage(fixture, {
    apps: ['chat'],
    vars: { CHAT_LEGACY_REDIRECT_STATUS: '301' },
    services: [{ binding: 'APP_CHAT', service: 'tuturuuu-chat' }],
  });
  const explicit301 = runRender(fixture);
  assert.equal(explicit301.status, 0, explicit301.stderr);
  assert.equal(
    JSON.parse(explicit301.stdout).vars.CHAT_LEGACY_REDIRECT_STATUS,
    '301'
  );

  // Stale 307 var in committed config when promoting to 301 must fail.
  writeFileSync(
    configPath,
    JSON.stringify({
      ...baseConfig,
      vars: { ...baseConfig.vars, CHAT_LEGACY_REDIRECT_STATUS: '307' },
    })
  );
  const stale307 = runRender(fixture);
  assert.equal(stale307.status, 1);
  assert.match(stale307.stderr, /Stale CHAT_LEGACY_REDIRECT_STATUS=307/u);

  // Orphan status var for an unlisted app must fail.
  rmSync(chatPath);
  writePreimage(fixture, { apps: [], vars: {}, services: [] });
  writeFileSync(
    configPath,
    JSON.stringify({
      ...baseConfig,
      vars: { ...baseConfig.vars, GHOST_LEGACY_REDIRECT_STATUS: '307' },
    })
  );
  const orphanVar = runRender(fixture);
  assert.equal(orphanVar.status, 1);
  assert.match(
    orphanVar.stderr,
    /Stale GHOST_LEGACY_REDIRECT_STATUS for unlisted legacy redirect app ghost/u
  );

  // Invalid committed status var must fail.
  writeFileSync(
    configPath,
    JSON.stringify({
      ...baseConfig,
      vars: { ...baseConfig.vars, LEARN_LEGACY_REDIRECT_STATUS: '302' },
    })
  );
  const invalidCommitted = runRender(fixture);
  assert.equal(invalidCommitted.status, 1);
  assert.match(
    invalidCommitted.stderr,
    /Invalid legacy redirect status for LEARN_LEGACY_REDIRECT_STATUS: "302"/u
  );

  // Unexpected keys in a declaration must fail.
  writeFileSync(configPath, JSON.stringify(baseConfig));
  writeFileSync(
    chatPath,
    JSON.stringify({
      service: 'tuturuuu-chat',
      status: '307',
      unexpected: true,
    })
  );
  const extraKey = runRender(fixture);
  assert.equal(extraKey.status, 1);
  assert.match(extraKey.stderr, /Unexpected keys in .*chat\.json: unexpected/u);

  // Unregistered redirect-apps fragment must fail.
  rmSync(chatPath);
  writeFileSync(
    join(fixture, 'apps/gateway/redirect-apps/unknown.json'),
    JSON.stringify({ service: 'tuturuuu-unknown', status: '307' })
  );
  const unregistered = runRender(fixture);
  assert.equal(unregistered.status, 1);
  assert.match(
    unregistered.stderr,
    /Unregistered legacy redirect declaration unknown\.json/u
  );
});

test('live pin listing strict host pay without status var defaults to 307 and blocks unverified 301', (t) => {
  const { fixture } = setupFixture(t, 'redirect-strict-live-default-');
  const configPath = join(fixture, relative(root, REDIRECT_CONFIG));
  const config = parseJsonc(readFileSync(configPath, 'utf8'));
  // Live baseline lists pay WITHOUT PAY_LEGACY_REDIRECT_STATUS (Worker default = 307).
  const liveApps = `${repoPin.vars.SUBDOMAIN_REDIRECT_APPS},pay`;
  const liveServices = [
    ...repoPin.services,
    { binding: 'APP_PAY', service: 'tuturuuu-pay' },
  ];
  // Committed config sets explicit PAY_LEGACY_REDIRECT_STATUS=301 with matching reviewedAdditions,
  // but omits QA promotion evidence. Renderer must treat live default as 307 and refuse!
  config.vars.SUBDOMAIN_REDIRECT_APPS = liveApps;
  config.vars.PAY_LEGACY_REDIRECT_STATUS = '301';
  config.services.push({ binding: 'APP_PAY', service: 'tuturuuu-pay' });
  writeFileSync(configPath, JSON.stringify(config));
  writePreimage(
    fixture,
    {
      apps: [],
      vars: { PAY_LEGACY_REDIRECT_STATUS: '301' },
      services: [],
    },
    {
      vars: { SUBDOMAIN_REDIRECT_APPS: liveApps },
      services: liveServices,
    }
  );
  const blocked = runRender(fixture);
  assert.equal(blocked.status, 1);
  assert.match(
    blocked.stderr,
    /Promotion of pay to 301 requires a verifiable QA promotion record/u
  );
});

test('verified QA promotion authorizes genuine live 307 -> 301 transition and rejects other changes', (t) => {
  const { fixture, headSha } = setupFixture(t, 'redirect-live-307-promote-', {
    initGit: true,
  });
  const configPath = join(fixture, relative(root, REDIRECT_CONFIG));
  const liveApps = `${repoPin.vars.SUBDOMAIN_REDIRECT_APPS},pay,chat`;
  const liveServices = [
    ...repoPin.services,
    { binding: 'APP_PAY', service: 'tuturuuu-pay' },
    { binding: 'APP_CHAT', service: 'tuturuuu-chat' },
  ];
  const liveOverrides = {
    vars: {
      SUBDOMAIN_REDIRECT_APPS: liveApps,
      PAY_LEGACY_REDIRECT_STATUS: '307',
      CHAT_LEGACY_REDIRECT_STATUS: '307',
    },
    services: liveServices,
  };

  const payReceiptSha = writeQaReceipt(fixture, 'QA-EXAMPLE-010', {
    id: 'QA-EXAMPLE-010',
    app: 'pay',
    status: '301',
    verdict: 'pass',
    reviewedHead: headSha,
  });
  const payDeclPath = join(fixture, 'apps/gateway/redirect-apps/pay.json');
  mkdirSync(dirname(payDeclPath), { recursive: true });
  writeFileSync(
    payDeclPath,
    JSON.stringify({
      service: 'tuturuuu-pay',
      status: '301',
      promotion: {
        qaEvidenceId: 'QA-EXAMPLE-010',
        evidenceSha256: payReceiptSha,
        reviewedHead: headSha,
      },
    })
  );

  // Positive: live pay=307 promoted to 301 with matching reviewedAdditions passes.
  const promotedConfig = parseJsonc(
    readFileSync(join(root, relative(root, REDIRECT_CONFIG)), 'utf8')
  );
  promotedConfig.vars.SUBDOMAIN_REDIRECT_APPS = liveApps;
  promotedConfig.vars.PAY_LEGACY_REDIRECT_STATUS = '301';
  promotedConfig.vars.CHAT_LEGACY_REDIRECT_STATUS = '307';
  promotedConfig.services.push(
    { binding: 'APP_PAY', service: 'tuturuuu-pay' },
    { binding: 'APP_CHAT', service: 'tuturuuu-chat' }
  );
  writeFileSync(configPath, JSON.stringify(promotedConfig));
  writePreimage(
    fixture,
    {
      apps: [],
      vars: { PAY_LEGACY_REDIRECT_STATUS: '301' },
      services: [],
    },
    liveOverrides
  );
  const ok = runRender(fixture);
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(JSON.parse(ok.stdout).vars.PAY_LEGACY_REDIRECT_STATUS, '301');
  assert.equal(JSON.parse(ok.stdout).vars.CHAT_LEGACY_REDIRECT_STATUS, '307');

  // Negative 1: different app (chat) promoted using only pay's QA evidence fails.
  const wrongAppConfig = structuredClone(promotedConfig);
  wrongAppConfig.vars.CHAT_LEGACY_REDIRECT_STATUS = '301';
  writeFileSync(configPath, JSON.stringify(wrongAppConfig));
  writePreimage(
    fixture,
    {
      apps: [],
      vars: {
        PAY_LEGACY_REDIRECT_STATUS: '301',
        CHAT_LEGACY_REDIRECT_STATUS: '301',
      },
      services: [],
    },
    liveOverrides
  );
  const diffApp = runRender(fixture);
  assert.equal(diffApp.status, 1);
  assert.match(
    diffApp.stderr,
    /Promotion of chat to 301 requires a verifiable QA promotion record/u
  );

  // Negative 2: different target status (302) fails.
  const wrongStatusConfig = structuredClone(promotedConfig);
  wrongStatusConfig.vars.PAY_LEGACY_REDIRECT_STATUS = '302';
  writeFileSync(configPath, JSON.stringify(wrongStatusConfig));
  writePreimage(
    fixture,
    {
      apps: [],
      vars: { PAY_LEGACY_REDIRECT_STATUS: '302' },
      services: [],
    },
    liveOverrides
  );
  const diffStatus = runRender(fixture);
  assert.equal(diffStatus.status, 1);

  // Negative 3: extra unrelated change alongside valid pay 307->301 promotion fails.
  const extraChangeConfig = structuredClone(promotedConfig);
  extraChangeConfig.vars.SHARED_HOST = 'evil.example';
  writeFileSync(configPath, JSON.stringify(extraChangeConfig));
  writePreimage(
    fixture,
    {
      apps: [],
      vars: {
        PAY_LEGACY_REDIRECT_STATUS: '301',
        SHARED_HOST: 'evil.example',
      },
      services: [],
    },
    liveOverrides
  );
  const unrelated = runRender(fixture);
  assert.equal(unrelated.status, 1);
  assert.match(unrelated.stderr, /SHARED_HOST/u);
});

test('QA promotion rejects annotated tag object SHA as reviewedHead', (t) => {
  const { fixture } = setupFixture(t, 'redirect-tag-sha-', { initGit: true });
  execFileSync(
    'git',
    [
      '-c',
      'user.name=test',
      '-c',
      'user.email=test@example.com',
      'tag',
      '-a',
      'v-fixture',
      '-m',
      'annotated tag',
    ],
    { cwd: fixture }
  );
  const tagSha = execFileSync('git', ['rev-parse', 'v-fixture'], {
    cwd: fixture,
    encoding: 'utf8',
  }).trim();
  const receiptSha = writeQaReceipt(fixture, 'QA-EXAMPLE-011', {
    id: 'QA-EXAMPLE-011',
    app: 'chat',
    status: '301',
    verdict: 'pass',
    reviewedHead: tagSha,
  });
  const chatDecl = join(fixture, 'apps/gateway/redirect-apps/chat.json');
  mkdirSync(dirname(chatDecl), { recursive: true });
  writeFileSync(
    chatDecl,
    JSON.stringify({
      service: 'tuturuuu-chat',
      status: '301',
      promotion: {
        qaEvidenceId: 'QA-EXAMPLE-011',
        evidenceSha256: receiptSha,
        reviewedHead: tagSha,
      },
    })
  );
  writePreimage(fixture, {
    apps: ['chat'],
    vars: { CHAT_LEGACY_REDIRECT_STATUS: '301' },
    services: [{ binding: 'APP_CHAT', service: 'tuturuuu-chat' }],
  });
  const rejected = runRender(fixture);
  assert.equal(rejected.status, 1);
  assert.match(rejected.stderr, /is not a commit object \(found tag\)/u);
});

test('readRegularReceiptFile fails closed on missing O_NOFOLLOW, symlinked dir, and directory swap', (t) => {
  const work = mkdtempSync(join(tmpdir(), 'redirect-dir-safety-'));
  t.after(() => rmSync(work, { recursive: true, force: true }));
  const qaDir = join(work, 'redirect-qa');
  const otherDir = join(work, 'other-qa');
  mkdirSync(qaDir);
  mkdirSync(otherDir);
  writeFileSync(join(qaDir, 'QA-EXAMPLE-020.json'), '{"ok":true}');
  writeFileSync(join(otherDir, 'QA-EXAMPLE-020.json'), '{"ok":true}');

  // 1. Missing O_NOFOLLOW fails closed (no fallback to 0).
  assert.throws(
    () =>
      readRegularReceiptFile(
        qaDir,
        'QA-EXAMPLE-020.json',
        'apps/gateway/redirect-qa/QA-EXAMPLE-020.json',
        'chat.json',
        {
          constants: {
            O_RDONLY: fsConstants.O_RDONLY,
            O_DIRECTORY: fsConstants.O_DIRECTORY,
            O_NOFOLLOW: undefined,
          },
        }
      ),
    /lacks O_NOFOLLOW\/O_DIRECTORY support/u
  );

  // 2. Symlinked evidence directory fails closed.
  const symDir = join(work, 'sym-qa');
  symlinkSync(otherDir, symDir);
  assert.throws(
    () =>
      readRegularReceiptFile(
        symDir,
        'QA-EXAMPLE-020.json',
        'apps/gateway/redirect-qa/QA-EXAMPLE-020.json',
        'chat.json'
      ),
    /must be a real directory \(symlinks are forbidden\)/u
  );

  // 3. Directory swapped between initial open and receipt read fails closed.
  let lstatCalls = 0;
  const fakeStat = (isDir, ino) => ({
    isSymbolicLink: () => false,
    isDirectory: () => isDir,
    isFile: () => !isDir,
    dev: 1,
    ino,
  });
  assert.throws(
    () =>
      readRegularReceiptFile(
        qaDir,
        'QA-EXAMPLE-020.json',
        'apps/gateway/redirect-qa/QA-EXAMPLE-020.json',
        'chat.json',
        {
          constants: fsConstants,
          lstatSync: (p) => {
            if (p === qaDir) {
              lstatCalls += 1;
              return fakeStat(true, lstatCalls === 1 ? 100 : 999);
            }
            return fakeStat(false, 200);
          },
          openSync: (p) => (p === qaDir ? 10 : 20),
          fstatSync: (fd) =>
            fd === 10 ? fakeStat(true, 100) : fakeStat(false, 200),
          readFileSync: () => Buffer.from('{"ok":true}'),
          closeSync: () => {},
        }
      ),
    /was replaced during receipt verification/u
  );
});

test('swapped receipt file with different valid content fails closed on authoritative SHA-256 hash', (t) => {
  const { fixture, headSha } = setupFixture(t, 'redirect-swap-hash-', {
    initGit: true,
  });
  const originalSha = writeQaReceipt(fixture, 'QA-EXAMPLE-030', {
    id: 'QA-EXAMPLE-030',
    app: 'chat',
    status: '301',
    verdict: 'pass',
    reviewedHead: headSha,
    note: 'original reviewed evidence',
  });
  // Swap receipt contents to a different structurally valid JSON document.
  writeQaReceipt(fixture, 'QA-EXAMPLE-030', {
    id: 'QA-EXAMPLE-030',
    app: 'chat',
    status: '301',
    verdict: 'pass',
    reviewedHead: headSha,
    note: 'swapped unauthorized evidence',
  });
  const chatDecl = join(fixture, 'apps/gateway/redirect-apps/chat.json');
  mkdirSync(dirname(chatDecl), { recursive: true });
  writeFileSync(
    chatDecl,
    JSON.stringify({
      service: 'tuturuuu-chat',
      status: '301',
      promotion: {
        qaEvidenceId: 'QA-EXAMPLE-030',
        evidenceSha256: originalSha,
        reviewedHead: headSha,
      },
    })
  );
  writePreimage(fixture, {
    apps: ['chat'],
    vars: { CHAT_LEGACY_REDIRECT_STATUS: '301' },
    services: [{ binding: 'APP_CHAT', service: 'tuturuuu-chat' }],
  });
  const swapped = runRender(fixture);
  assert.equal(swapped.status, 1);
  assert.match(swapped.stderr, /QA evidence receipt SHA-256 mismatch/u);
});

test('noncanonical status key in committed wrangler config fails closed', (t) => {
  const { fixture } = setupFixture(t, 'redirect-noncanonical-key-');
  const configPath = join(fixture, relative(root, REDIRECT_CONFIG));
  const config = parseJsonc(readFileSync(configPath, 'utf8'));
  config.vars.pay_LEGACY_REDIRECT_STATUS = '307';
  writeFileSync(configPath, JSON.stringify(config));
  writePreimage(fixture, { apps: [], vars: {}, services: [] });
  const fail = runRender(fixture);
  assert.equal(fail.status, 1);
  assert.match(fail.stderr, /Noncanonical legacy redirect status key/u);
});
