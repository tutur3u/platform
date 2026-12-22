import assert from 'node:assert/strict';
import { scanBuildOutput } from '../../apps/sso-signer/scripts/check-build-output.mjs';
import { readBuildOutputConfig } from './cf-worker-parity.mjs';
import { verifySsoSignerOutput } from './sso-signer-output-validation.mjs';

// Usage: node scripts/ci/verify-sso-signer-output.mjs <app-dir> [--publish]
// Checks the Build Output against this job's own SSO_SIGNER_* variables.
try {
  const [appDir, option, extra] = process.argv.slice(2);
  assert.ok(
    appDir &&
      extra === undefined &&
      (option === undefined || option === '--publish'),
    'usage'
  );
  const { deployedScripts, hits } = scanBuildOutput(appDir);
  assert.ok(deployedScripts > 0 && hits.length === 0, 'unchecked signing path');
  verifySsoSignerOutput(
    readBuildOutputConfig(appDir, { verifyEntrypoint: true }),
    process.env,
    { publish: option === '--publish' }
  );
  console.log('SSO signer Build Output verified');
} catch (error) {
  // The failed rule only: an assertion can carry the compared values.
  const rule =
    error?.code === 'ERR_ASSERTION' && !error.generatedMessage
      ? error.message.split('\n')[0]
      : 'unreadable output';
  console.error(`SSO signer Build Output rejected: ${rule}`);
  process.exitCode = 1;
}
