#!/usr/bin/env node
// Checks the finished JavaScript bundle of a store build.
//
//   check-bundle.js <bundle file> <flavor>
//
// Hermes keeps string literals readable, so the file shows which start screen
// it contains: sample data in the test app, sign-in in the public app.
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');

const SIGN_IN = '/api/v1/auth/password-login';
const SAMPLE_PREVIEW = 'TUTURUUU_SAMPLE_PREVIEW_V1';
// index.request-check.tsx talks to a server on the test machine.
const REQUEST_CHECK = 'TUTURUUU_REQUEST_CHECK_V1';
// Anyone can download the app and the build artifacts.
const PRIVATE_VALUES = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\\nr]*[A-Za-z0-9+/=]{40}/,
  /sb_secret_[A-Za-z0-9_-]{16}/,
];

function checkBundle(content, flavor) {
  assert(['development', 'production'].includes(flavor), 'Unknown flavor');
  assert(content.length > 0, 'The JavaScript bundle is empty');
  const text = content.toString('latin1');
  // Messages never repeat what was found.
  for (const pattern of PRIVATE_VALUES)
    assert(!pattern.test(text), 'The bundle contains a private value');
  assert(
    !text.includes(REQUEST_CHECK),
    'The bundle contains the request check'
  );
  if (flavor === 'development') {
    assert(text.includes(SAMPLE_PREVIEW), 'The bundle has no sample preview');
    return;
  }
  assert(text.includes(SIGN_IN), 'The bundle has no sign-in');
  assert(!text.includes(SAMPLE_PREVIEW), 'The bundle opens the sample preview');
}

if (require.main === module)
  checkBundle(readFileSync(process.argv[2]), process.argv[3]);
module.exports = { checkBundle };
