#!/usr/bin/env node
// Writes what a React Native store run built and delivered. The app files are
// deleted from GitHub, so their checksums and the store result are what stays.
//
//   react-native-receipt.mjs <receipt.json>
import assert from 'node:assert/strict';
import { appendFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const RESULTS = {
  prepared: 'signed and checked, not uploaded',
  uploaded: 'uploaded and confirmed by the store',
  'already-present':
    'the store already held this build number; the file of this run was not sent',
  stopped: 'stopped before the upload; nothing was sent',
  unconfirmed: 'upload asked for but not confirmed; check the store',
};

export function receipt(env) {
  const field = (name, pattern) => {
    assert.match(env[name] ?? '', pattern, `${name} is invalid`);
    return env[name];
  };
  const digest = /^[0-9a-f]{64}$/;
  const asked = field('MOBILE_RN_UPLOAD', /^(?:true|false)$/) === 'true';
  const unsent = env.DELIVERY_OUTCOME === 'skipped' ? 'stopped' : 'unconfirmed';
  const result = asked ? env.DELIVERY_RESULT || unsent : 'prepared';
  assert(Object.hasOwn(RESULTS, result), 'Unknown delivery result');
  return {
    platform: field('MOBILE_PLATFORM', /^(?:android|ios)$/),
    source: field('SOURCE_SHA', /^[0-9a-f]{40}$/),
    version: field('MOBILE_BUILD_NAME', /^\d{1,5}\.\d{1,5}\.\d{1,5}$/),
    build: Number(field('MOBILE_BUILD_NUMBER', /^[1-9]\d{0,8}$/)),
    run: `${field('GITHUB_RUN_ID', /^\d+$/)}/${field('GITHUB_RUN_ATTEMPT', /^\d+$/)}`,
    unsignedSha256: field('MOBILE_RN_COMPILED_SHA256', digest),
    signedSha256: field('MOBILE_RN_SIGNED_SHA256', digest),
    certificateSha256: field('MOBILE_RN_CERTIFICATE_SHA256', digest),
    result,
    meaning: RESULTS[result],
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const content = `${JSON.stringify(receipt(process.env), null, 2)}\n`;
  writeFileSync(process.argv[2], content);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(
      process.env.GITHUB_STEP_SUMMARY,
      `### React Native store build\n\n\`\`\`json\n${content}\`\`\`\n`
    );
}
