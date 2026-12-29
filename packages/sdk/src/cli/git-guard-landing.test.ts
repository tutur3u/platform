import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { runPrePushGuard } from './git-guard-hook';

// Keep real range and attribution checks. The shared verifier has separate
// API fixture tests in scripts/ci/land-main.test.mjs.
const proof = vi.hoisted(() => ({
  verifyLandingApprovals: vi.fn(),
  verifyLanding: vi.fn(),
}));
vi.mock('./git-guard-landing.mjs', async (original) => ({
  ...(await original<typeof import('./git-guard-landing.mjs')>()),
  ...proof,
}));

describe('platform landing hook', () => {
  let home = '';
  let base = '';
  let head = '';
  let credited = '';
  const zero = '0'.repeat(40);
  const git = (...args: string[]) =>
    execFileSync('git', args, {
      cwd: home,
      env: {
        HOME: home,
        PATH: process.env.PATH,
        GIT_CONFIG_GLOBAL: '/dev/null',
        GIT_CONFIG_NOSYSTEM: '1',
      },
      encoding: 'utf8',
    }).trim();
  const commit = (value: string, message: string) => {
    writeFileSync(join(home, 'readme.txt'), value);
    git('add', 'readme.txt');
    git('commit', '-qm', message);
    return git('rev-parse', 'HEAD');
  };
  const update = (branch: string, tip: string, old: string) =>
    `HEAD ${tip} refs/heads/${branch} ${old}\n`;
  const run = (input = update('main', head, base)) =>
    runPrePushGuard({
      cwd: home,
      home,
      input,
      remoteUrl: 'https://github.com/tutur3u/platform.git',
      stderr: () => {},
    });

  beforeAll(() => {
    home = mkdtempSync(join(tmpdir(), 'ttr-guard-landing-'));
    writeFileSync(join(home, 'config.json'), '{"enabled":true}');
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'vhpx');
    git('config', 'user.email', 'contact@vohoangphuc.com');
    base = commit('original', 'initial');
    head = commit('change', 'reviewed');
    credited = commit('extra', 'extra\n\nCo-authored-by: Someone');
    git('update-ref', `refs/remotes/origin/land/${base}-${credited}`, credited);
  });
  beforeEach(() => {
    vi.stubEnv('TTR_LANDING_SOURCES', head);
    proof.verifyLandingApprovals.mockReset().mockReturnValue(true);
    proof.verifyLanding.mockReset().mockReturnValue(true);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });
  afterAll(() => rmSync(home, { recursive: true, force: true }));

  it('creates the reviewed candidate once and rechecks approvals on main', async () => {
    const ref = `land/${base}-${head}`;
    expect(await run(update(ref, head, zero))).toBe(0);
    expect(proof.verifyLanding).not.toHaveBeenCalled();
    expect(await run(update(ref, head, base))).toBe(1);
    expect(await run(update(ref, credited, zero))).toBe(1);
    expect(await run()).toBe(0);
    expect(proof.verifyLandingApprovals).toHaveBeenCalledTimes(3);
    expect(proof.verifyLanding).toHaveBeenCalledWith(
      expect.objectContaining({ base, head })
    );
    const log = readFileSync(join(home, 'log.jsonl'), 'utf8').trim();
    expect(JSON.parse(log.split('\n').at(-1)!)).toMatchObject({
      event: 'allowed',
      code: 'landing-verified',
      ref: 'main',
      sha: head,
    });
    expect(await run(update(ref, zero, head))).toBe(0);
  });

  it('refuses a review withdrawn during the final verdict read', async () => {
    proof.verifyLanding.mockImplementationOnce(() => {
      proof.verifyLandingApprovals.mockReturnValue(false);
      return true;
    });
    expect(await run()).toBe(1);
    expect(proof.verifyLandingApprovals).toHaveBeenCalledTimes(2);
    expect(proof.verifyLanding).toHaveBeenCalledTimes(1);
  });

  it('refuses absent, pending or invalid verdicts', async () => {
    proof.verifyLanding
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(undefined)
      .mockImplementationOnce(() => {
        throw new Error('unavailable');
      });
    for (let i = 0; i < 3; i++) expect(await run()).toBe(1);
    expect(proof.verifyLanding).toHaveBeenCalledTimes(3);
  });

  it('refuses missing approval even with a matching candidate', async () => {
    proof.verifyLandingApprovals.mockReturnValue(false);
    expect(await run(update(`land/${base}-${head}`, head, zero))).toBe(1);
    expect(await run()).toBe(1);
    expect(proof.verifyLanding).not.toHaveBeenCalled();
  });

  it('rejects rewrites, mixed pushes, production and previously published credits', async () => {
    expect(await run(update('main', base, head))).toBe(1);
    expect(await run(update('production', head, base))).toBe(1);
    expect(
      await run(update('main', head, base) + update('land/x', head, zero))
    ).toBe(1);
    expect(await run(update('main', credited, base))).toBe(1);
    expect(proof.verifyLanding).not.toHaveBeenCalled();
  });
});
