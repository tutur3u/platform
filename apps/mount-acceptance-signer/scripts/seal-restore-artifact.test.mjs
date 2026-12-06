import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { assertDarkProfile, sealAndRestore } from './seal-restore-artifact.mjs';

const dirs = [];
const PROFILE = {
  name: 'tuturuuu-mount-acceptance-signer',
  workersDev: false,
  previewUrls: false,
  limits: { cpuMs: 30, subrequests: 4 },
  observability: { logs: { invocationLogs: false } },
  env: {
    MOUNT_ACCEPTANCE_SIGNING_KEY: { type: 'secret' },
    MOUNT_ACCEPTANCE_CALLER_KEY: { type: 'secret' },
    SIGNER_LEDGER: { type: 'durable-object' },
  },
  exports: { SignerLedger: { type: 'durable-object' } },
};

function app(config = PROFILE) {
  const dir = mkdtempSync(join(tmpdir(), 'mount-seal-'));
  dirs.push(dir);
  const worker = join(dir, '.cloudflare/output/v0/workers/default');
  mkdirSync(join(worker, 'bundle'), { recursive: true });
  writeFileSync(join(worker, 'worker.config.json'), JSON.stringify(config));
  writeFileSync(join(worker, 'bundle/index.js'), 'export default {};');
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

describe('seal and restore', () => {
  it('restores a byte-identical artifact and names its bundle', () => {
    const dir = app();
    const out = join(mkdtempSync(join(tmpdir(), 'mount-seal-out-')), 'work');
    dirs.push(join(out, '..'));
    const { manifest, bundle } = sealAndRestore(out, dir);
    expect(manifest).toMatch(
      /^[a-f0-9]{64} {2}v0\/workers\/default\/bundle\/index\.js\n/mu
    );
    expect(readFileSync(bundle, 'utf8')).toBe('export default {};');
    expect(readFileSync(join(out, 'SEALED.sha256'), 'utf8')).toBe(manifest);
  });

  it('refuses a profile with a route, a domain, a trigger or an extra binding', () => {
    expect(() => assertDarkProfile(PROFILE)).not.toThrow();
    for (const extra of [
      { routes: ['x'] },
      { domains: ['x'] },
      { triggers: {} },
      { queues: {} },
      { crons: [] },
      { workersDev: true },
      { previewUrls: true },
    ]) {
      expect(() => assertDarkProfile({ ...PROFILE, ...extra })).toThrow();
    }
    expect(() =>
      assertDarkProfile({
        ...PROFILE,
        env: { ...PROFILE.env, CF_API_TOKEN: { type: 'secret' } },
      })
    ).toThrow();
    expect(() =>
      assertDarkProfile({ ...PROFILE, limits: { cpuMs: 50, subrequests: 4 } })
    ).toThrow();
  });

  it('refuses to seal over a non-empty work dir or without a build', () => {
    const dir = app();
    const out = mkdtempSync(join(tmpdir(), 'mount-seal-out-'));
    dirs.push(out);
    writeFileSync(join(out, 'x'), 'x');
    expect(() => sealAndRestore(out, dir)).toThrow(/new or empty/u);
    const empty = mkdtempSync(join(tmpdir(), 'mount-seal-empty-'));
    dirs.push(empty);
    expect(() => sealAndRestore(join(empty, 'w'), empty)).toThrow(
      /build first/u
    );
  });
});
