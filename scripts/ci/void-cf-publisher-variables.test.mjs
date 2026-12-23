import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { buildOutputTreeDigest } from './cf-build-output-tree.mjs';
import { publish } from './void-cf-publisher.mjs';

const ACCOUNT = 'e8912e2867beecc673d171907bf09649';
const SERVING = '11111111-1111-4111-8111-111111111111';
const NEXT = '22222222-2222-4222-8222-222222222222';
const text = (name, value) => ({ name, type: 'plain_text', text: value });
const secret = { name: 'TOKEN', type: 'secret_text' };

/** Publishes `env` over a version with `live` bindings; returns cf's calls. */
function attempt({ env, live, varOverrides = [], strict = true }) {
  const build = mkdtempSync(join(tmpdir(), 'void-cf-variables-'));
  const calls = [];
  try {
    const dir = join(build, '.cloudflare/output/v1/workers/default');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(build, '.cloudflare/output/v1/config.json'), '{}');
    writeFileSync(join(dir, 'worker.config.json'), JSON.stringify({ env }));
    writeFileSync(
      join(build, 'void-cf-receipt.json'),
      JSON.stringify({
        worker: 'app',
        varOverrides,
        treeSha256: buildOutputTreeDigest(build),
      })
    );
    const emitted = Object.entries(env).map(([name, { value }]) =>
      text(name, value)
    );
    const exec = (_bin, args) => {
      const cli = args.slice(args.indexOf('cf') + 1).join(' ');
      calls.push(cli);
      if (cli.startsWith('workers deployments list'))
        return JSON.stringify({
          deployments: [
            { versions: [{ version_id: SERVING, percentage: 100 }] },
          ],
        });
      if (cli.startsWith(`workers versions get ${SERVING}`))
        return JSON.stringify({ bindings: live });
      if (cli.startsWith(`workers versions get ${NEXT}`))
        return JSON.stringify({ bindings: [...emitted, secret] });
      if (cli.startsWith('workers versions list'))
        return JSON.stringify([{ id: NEXT }]);
      if (cli.startsWith('workers versions create'))
        return `Worker Version ID: ${NEXT}\n`;
      throw new Error(`unexpected cf ${cli}`);
    };
    let error;
    try {
      publish(
        { build, worker: 'app', message: 'sha', strict },
        { exec, sleep: () => {}, env: { CLOUDFLARE_ACCOUNT_ID: ACCOUNT } }
      );
    } catch (caught) {
      error = caught;
    }
    const uploaded = calls.some((call) =>
      call.startsWith('workers versions create')
    );
    return { error, uploaded };
  } finally {
    rmSync(build, { recursive: true, force: true });
  }
}

test('a changed or lost plain variable is refused before the upload', () => {
  const live = [text('SITE', 'live-value'), secret];
  for (const env of [
    { SITE: { type: 'text', value: 'other-value' } },
    { SITE: { type: 'text', value: 'live-value ' } },
    { SITE: { type: 'json', value: 'live-value' } },
    { SITE: { type: 'secret' } },
    {},
  ]) {
    const { error, uploaded } = attempt({ env, live });
    assert.match(
      error?.message ?? 'published',
      /^refusing before the upload: SITE differ/u
    );
    assert.doesNotMatch(error.message, /live-value|other-value/u);
    assert.equal(uploaded, false);
  }
});

test('equal variables, declared overrides and lenient uploads still publish', () => {
  const live = [text('SITE', 'live-value'), secret];
  const same = { SITE: { type: 'text', value: 'live-value' } };
  const other = { SITE: { type: 'text', value: 'other-value' } };
  for (const options of [
    { env: same },
    { env: other, varOverrides: ['SITE'] },
    { env: other, strict: false },
  ]) {
    const { error, uploaded } = attempt({ live, ...options });
    assert.equal(error, undefined);
    assert.equal(uploaded, true);
  }
});

test('a new variable is still judged on the uploaded version', () => {
  const env = { ADDED: { type: 'text', value: 'x' } };
  const { error, uploaded } = attempt({ env, live: [secret] });
  assert.match(
    error?.message ?? 'published',
    /^uploaded version rejected: ADDED/u
  );
  assert.equal(uploaded, true);
});
