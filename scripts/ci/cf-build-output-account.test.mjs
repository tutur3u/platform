import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  assertBuildOutputAccount,
  BUILD_OUTPUT_PREFIX,
} from './cf-build-output-account.mjs';
import { runCfPrebuilt } from './cf-build-output-publisher.mjs';

const CLI = fileURLToPath(
  new URL('./cf-build-output-account.mjs', import.meta.url)
);
const ACCOUNT = 'a'.repeat(32);
const OTHER = 'b'.repeat(32);
const TOKEN = 'cf-account-test-token-0123456789';
const REQUIRED = /CLOUDFLARE_ACCOUNT_ID is required/u;
const MISMATCH = /differs from the sealed Build Output account/u;

function buildOutput(settings) {
  const root = mkdtempSync(join(tmpdir(), 'cf-build-output-account-'));
  const output = join(root, BUILD_OUTPUT_PREFIX);
  mkdirSync(output, { recursive: true });
  writeFileSync(
    join(output, 'config.json'),
    JSON.stringify(settings === undefined ? {} : { settings })
  );
  return root;
}

function withBuild(settings, run) {
  const root = buildOutput(settings);
  try {
    return run(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function cli(root, account) {
  const env = { PATH: process.env.PATH, CLOUDFLARE_API_TOKEN: TOKEN };
  if (account !== undefined) env.CLOUDFLARE_ACCOUNT_ID = account;
  return spawnSync(process.execPath, [CLI, root], { env, encoding: 'utf8' });
}

function assertRefused(result, pattern) {
  const output = `${result.stdout}\n${result.stderr}`;
  assert.notEqual(result.status, 0, output);
  assert.match(output, pattern);
  assert.ok(!output.includes(TOKEN), 'the API token must not be printed');
  assert.ok(!output.includes(ACCOUNT), 'the account must not be printed');
  assert.ok(!output.includes(OTHER), 'the account must not be printed');
}

for (const [name, account] of [
  ['an unset', undefined],
  ['an empty', ''],
  ['a whitespace-only', ' \t\n '],
]) {
  test(`${name} account refuses even when the artifact names one`, () =>
    withBuild({ accountId: ACCOUNT }, (root) => {
      assert.throws(() => assertBuildOutputAccount(root, account), REQUIRED);
      assertRefused(cli(root, account), REQUIRED);
    }));

  test(`${name} account refuses when the artifact names none`, () =>
    withBuild(undefined, (root) => {
      assert.throws(() => assertBuildOutputAccount(root, account), REQUIRED);
      assertRefused(cli(root, account), REQUIRED);
    }));
}

test('a matching account passes', () =>
  withBuild({ accountId: ACCOUNT }, (root) => {
    assert.doesNotThrow(() => assertBuildOutputAccount(root, ACCOUNT));
    const result = cli(root, ACCOUNT);
    assert.equal(result.status, 0, result.stderr);
  }));

test('a different account refuses without printing either account', () =>
  withBuild({ accountId: OTHER }, (root) => {
    assert.throws(() => assertBuildOutputAccount(root, ACCOUNT), MISMATCH);
    assertRefused(cli(root, ACCOUNT), MISMATCH);
  }));

test('an artifact without an embedded account skips only the comparison', () =>
  withBuild({}, (root) => {
    assert.doesNotThrow(() => assertBuildOutputAccount(root, ACCOUNT));
    assert.equal(cli(root, ACCOUNT).status, 0);
    assertRefused(cli(root, undefined), REQUIRED);
  }));

test('an artifact without settings skips only the comparison', () =>
  withBuild(undefined, (root) => {
    assert.doesNotThrow(() => assertBuildOutputAccount(root, ACCOUNT));
    assert.throws(() => assertBuildOutputAccount(root, ''), REQUIRED);
  }));

test('a non-string account refuses', () =>
  withBuild({}, (root) => {
    for (const account of [null, 0, {}])
      assert.throws(() => assertBuildOutputAccount(root, account), REQUIRED);
  }));

test('a credentialed publication refuses before cf starts without an account', () =>
  withBuild({ accountId: ACCOUNT }, (root) => {
    for (const traffic of ['activate', 'version-only'])
      for (const accountId of [undefined, '', '   '])
        assert.throws(
          () =>
            runCfPrebuilt({
              env: {},
              appRoot: root,
              traffic,
              dryRun: false,
              sha: 'sha',
              digest: 'digest',
              workerName: 'app',
              cfToken: TOKEN,
              accountId,
              exec: () => assert.fail('cf must not start without an account'),
            }),
          (error) => {
            assert.match(error.message, REQUIRED);
            assert.ok(!error.message.includes(TOKEN));
            return true;
          }
        );
  }));

test('an uncredentialed dry run still compares a supplied account only', () =>
  withBuild({ accountId: OTHER }, (root) => {
    const dryRun = (accountId) =>
      runCfPrebuilt({
        env: {},
        appRoot: root,
        traffic: 'activate',
        dryRun: true,
        sha: 'sha',
        digest: 'dry-run',
        workerName: 'app',
        accountId,
        exec: () => Buffer.from(''),
      });
    assert.doesNotThrow(() => dryRun(undefined));
    assert.throws(() => dryRun(ACCOUNT), MISMATCH);
  }));
