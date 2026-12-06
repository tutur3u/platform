// Sibling transition tests for gateway mount admission. Uses SCANNER from
// cli-usage-ratchet.js so this file stays outside the CLI token ratchet while
// testing validateAllowlistTransition directly.
const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { SCANNER } = require('../check-changed/cli-usage-ratchet.js');
const {
  UNSAFE_GATEWAY_CONFIG,
  datedMountRefProblems,
} = require('./gateway-mount-admission.js');

const ROOT = path.resolve(__dirname, '..', '..');
const {
  GATEWAY_MOUNT_CONFIG,
  admissionCommitProblems: exportedAdmissionCommitProblems,
  datedMountRefProblems: exportedDatedMountRefProblems,
  validateAllowlistTransition,
} = require(path.join(ROOT, SCANNER));

const DIGEST_PREV = 'a'.repeat(64);
const DIGEST_NEXT = 'b'.repeat(64);
const GAPS = {
  'pending-migration': {
    reason: 'Retained until the migration gap closes.',
  },
};
const PREVIOUS = {
  gaps: GAPS,
  files: {
    [GATEWAY_MOUNT_CONFIG]: {
      lines: 1,
      uses: 1,
      gap: 'pending-migration',
      digest: DIGEST_PREV,
      admitted: {
        decision: 'IRIS-GATEWAY-MOUNT-ADMISSION-20261128/ai',
        reason: 'Prior admitted mount.',
      },
    },
  },
};

function gatewayAllowlist(decision, digest = DIGEST_NEXT) {
  return {
    gaps: GAPS,
    files: {
      [GATEWAY_MOUNT_CONFIG]: {
        lines: 1,
        uses: 1,
        gap: 'pending-migration',
        digest,
        admitted: {
          decision,
          reason: 'Reviewed gateway mount admission.',
        },
      },
    },
  };
}

test('dated standing-rule refs bind to the exact single added app', () => {
  const storefrontRef = 'IRIS-GATEWAY-MOUNT-ADMISSION-20261128/storefront';
  const researchRef = 'IRIS-GATEWAY-MOUNT-ADMISSION-20261206/research';

  // Exact single-app match passes.
  assert.deepEqual(
    validateAllowlistTransition(PREVIOUS, gatewayAllowlist(storefrontRef), {
      mountsAdded: ['storefront'],
    }),
    []
  );
  assert.deepEqual(
    validateAllowlistTransition(PREVIOUS, gatewayAllowlist(researchRef), {
      mountsAdded: ['research'],
    }),
    []
  );
  assert.deepEqual(
    validateAllowlistTransition(PREVIOUS, gatewayAllowlist(storefrontRef), {
      mountsAdded: [],
    }),
    []
  );

  // Cross-app and unlisted-app reuse under a dated ref are refused.
  for (const [decision, mountsAdded, expected] of [
    [storefrontRef, ['research'], /admits only \/storefront, not \/research/u],
    [storefrontRef, ['unlisted'], /admits only \/storefront, not \/unlisted/u],
    [researchRef, ['unlisted'], /admits only \/research, not \/unlisted/u],
    [researchRef, ['forms'], /admits only \/research, not \/forms/u],
  ]) {
    const problems = validateAllowlistTransition(
      PREVIOUS,
      gatewayAllowlist(decision),
      { mountsAdded }
    );
    assert.ok(problems.length > 0, `${decision} ${mountsAdded.join(',')}`);
    assert.match(problems.join('\n'), expected);
  }

  // Adding two apps under a single dated ref is refused.
  for (const [decision, mountsAdded] of [
    [storefrontRef, ['storefront', 'forms']],
    [researchRef, ['research', 'storefront']],
    [storefrontRef, ['storefront', 'storefront']],
  ]) {
    const problems = validateAllowlistTransition(
      PREVIOUS,
      gatewayAllowlist(decision),
      { mountsAdded }
    );
    assert.ok(problems.length > 0, `${decision} ${mountsAdded.join(',')}`);
    assert.match(problems.join('\n'), /admits only one mount/u);
  }
});

test('datedMountRefProblems ignores the unsafe marker while unsafe keys stay refused', () => {
  const researchRef = 'IRIS-GATEWAY-MOUNT-ADMISSION-20261206/research';
  const storefrontRef = 'IRIS-GATEWAY-MOUNT-ADMISSION-20261128/storefront';

  assert.deepEqual(
    datedMountRefProblems(GATEWAY_MOUNT_CONFIG, gatewayAllowlist(researchRef), [
      'research',
      UNSAFE_GATEWAY_CONFIG,
    ]),
    []
  );
  const matchingUnsafe = validateAllowlistTransition(
    PREVIOUS,
    gatewayAllowlist(researchRef),
    { mountsAdded: ['research', UNSAFE_GATEWAY_CONFIG] }
  );
  assert.equal(matchingUnsafe.length, 1);
  assert.match(matchingUnsafe[0], /__proto__, constructor and prototype/u);

  const mismatchedUnsafe = validateAllowlistTransition(
    PREVIOUS,
    gatewayAllowlist(storefrontRef),
    { mountsAdded: ['research', UNSAFE_GATEWAY_CONFIG] }
  );
  assert.match(mismatchedUnsafe.join('\n'), /__proto__, constructor/u);
  assert.match(
    mismatchedUnsafe.join('\n'),
    /admits only \/storefront, not \/research/u
  );
  assert.equal(typeof exportedAdmissionCommitProblems, 'function');
  assert.equal(exportedDatedMountRefProblems, datedMountRefProblems);
});
