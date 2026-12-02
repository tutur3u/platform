import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { MEET_ALLOW_UNTRUSTED_LOCAL_IP } from './guest-risk-refusal';

/**
 * Tracked deploy configuration and scripts: every TOML, JSON and JSONC file
 * (Worker, Vercel and package configs among them), every YAML file
 * (workflows included), shell scripts, Dockerfiles, CI definitions, and
 * tracked env and local Worker variable files.
 */
const DEPLOY_CONFIG = [
  ':(glob)**/*.toml',
  ':(glob)**/*.json',
  ':(glob)**/*.jsonc',
  ':(glob)**/*.yml',
  ':(glob)**/*.yaml',
  ':(glob).github/workflows/**',
  ':(glob)**/*.sh',
  ':(glob)**/Dockerfile*',
  ':(glob)**/*.ci.ts',
  ':(glob)**/.env*',
  ':(glob)**/*.env',
  ':(glob)**/*.env.*',
  ':(glob)**/.dev.vars*',
];

it('keeps the local untrusted-IP flag out of every deploy configuration', () => {
  const root = execFileSync('git', ['rev-parse', '--show-toplevel'], {
    encoding: 'utf8',
  }).trim();
  const files = execFileSync('git', ['ls-files', '--', ...DEPLOY_CONFIG], {
    cwd: root,
    encoding: 'utf8',
  })
    .split('\n')
    .filter(Boolean);
  // The Meet Worker configuration is among them.
  expect(files.some((file) => /^apps\/meet\/[^/]+\.jsonc$/.test(file))).toBe(
    true
  );
  for (const kind of [
    /^\.github\/workflows\/.+\.ya?ml$/,
    /\.sh$/,
    /(^|\/)Dockerfile[^/]*$/,
    /(^|\/)\.env\.example$/,
  ])
    expect(files.some((file) => kind.test(file))).toBe(true);
  const offending = files.filter((file) =>
    readFileSync(join(root, file), 'utf8').includes(
      MEET_ALLOW_UNTRUSTED_LOCAL_IP
    )
  );
  expect(offending).toEqual([]);
});
