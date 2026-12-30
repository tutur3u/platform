#!/usr/bin/env node
/** Searches every frame of the recordings. Runs on a Mac. */
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { judgeRecordings } from './judge.mjs';
import { PEOPLE } from './stand-in.mjs';

const [platform, folder] = process.argv.slice(2);
const source = fileURLToPath(new URL('read-recordings.swift', import.meta.url));
const program = path.join(mkdtempSync(path.join(tmpdir(), 'read-')), 'read');
execFileSync('xcrun', ['swiftc', '-O', source, '-o', program], {
  stdio: 'inherit',
  timeout: 300_000,
});
const names = ['normal-1', 'normal-2', 'mixed-up-2'];
const found = JSON.parse(
  execFileSync(
    program,
    [
      Object.values(PEOPLE)
        .map(({ word }) => word)
        .join(),
      ...names.map((name) => path.join(folder, `${name}.mp4`)),
    ],
    {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit'],
      timeout: 2_700_000,
    }
  )
);
const problems = judgeRecordings(found);
const summary = [
  `### Every frame of the ${platform} recordings: ${problems.length ? 'failed' : 'passed'}`,
  '',
  ...problems.map((text) => `- ${text}`),
  ...names.map(
    (name) =>
      `- ${name}: ${found[name].frames} frames, ${found[name].different} different, text read: ${found[name].words.join(', ') || 'none'}`
  ),
  '',
].join('\n');
console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY)
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
if (problems.length) process.exitCode = 1;
