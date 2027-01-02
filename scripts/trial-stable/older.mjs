// What both trials with the public 1.1.1 need on a hosted Mac before its start.
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { newKeychain, PATHS, run } from '../desktop-canary/signed-use/mac.mjs';
import { OLDER } from '../desktop-stable/contract.mjs';
import { need } from '../desktop-stable/made-up.mjs';

const codeOf = (path) =>
  /^CDHash=([a-f0-9]{40})$/mu.exec(
    execFileSync('/bin/sh', ['-c', 'codesign -dvvv "$0" 2>&1', path], {
      encoding: 'utf8',
    })
  )[1];

/**
 * Puts a made-up entry into the trial's own keychain that every program may
 * read. An app without a certificate is another program to macOS than 1.1.1. In
 * a signed release, both have the same certificate, which opens the entry.
 */
export function openEntry(program, account, service, value) {
  const entry = ['-a', account, '-s', service];
  run(
    ...['security', 'add-generic-password', ...entry, '-w', value, '-A'],
    PATHS.keychain
  );
  run(
    ...['security', 'set-generic-password-partition-list', '-S'],
    `apple-tool:,apple:,teamid:8H6TTBD6T8,cdhash:${codeOf(program)}`,
    ...[...entry, '-k', 'made-up', PATHS.keychain]
  );
}

/** The exact public 1.1.1, a new keychain, and the key of the planner in it. */
export async function prepare(app, zip) {
  const answer = await fetch(
    'https://tuturuuu.com/desktop/download/1.1.1/Tuturuuu-macos-arm64.zip'
  );
  const bytes = Buffer.from(await answer.arrayBuffer());
  const sum = createHash('sha256').update(bytes).digest('hex');
  need(sum === OLDER['1.1.1'].sha256, 'These are not the public bytes');
  writeFileSync(zip, bytes);
  newKeychain();
  openEntry(
    app,
    'Tuturuuu Desktop Key',
    'Tuturuuu Desktop Safe Storage',
    randomBytes(16).toString('base64')
  );
}
