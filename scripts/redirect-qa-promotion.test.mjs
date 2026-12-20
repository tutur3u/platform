import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  constants as fsConstants,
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
import {
  parseJsonc,
  readRegularReceiptFile,
  REDIRECT_CONFIG,
} from './active-app-mounts.mjs';
import {
  repoPin,
  root,
  runRender,
  setupFixture,
  writePreimage,
  writeQaReceipt,
} from './redirect-test-helpers.mjs';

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

test('noncanonical status key in committed redirect config fails closed', (t) => {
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
