import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { verifySealedFamily } from './web-vinext-sealed-artifact.mjs';
import { sealedPublishBindings } from './web-mount-publication.mjs';
import { VINEXT_FAMILIES } from './web-vinext-hosted-provider.mjs';
const FAMILY_IDS = new Set(VINEXT_FAMILIES);

export function selectFamilies(input) {
  const names = String(input ?? '')
    .split(',')
    .map((name) => name.trim());
  assert.ok(
    names.every((name) => FAMILY_IDS.has(name)),
    'Provide a nonempty comma-separated allowlist of Vinext families'
  );
  assert.equal(
    new Set(names).size,
    names.length,
    'Duplicate family in allowlist'
  );
  return names;
}

export function readPublishPlan({ directory, sha, runId, families }) {
  const plan = JSON.parse(readFileSync(join(directory, 'plan.json'), 'utf8'));
  assert.equal(plan.sha, sha, 'Prepared production SHA changed');
  assert.equal(plan.runId, runId, 'Prepared seal run changed');
  const selected = selectFamilies(families);
  assert.deepEqual(
    Object.keys(plan.families),
    selected,
    'Prepared selection changed'
  );
  return {
    ...plan,
    targets: selected.map((family) => {
      const dir = join(directory, 'sealed', family);
      const { seal, sealSha256 } = verifySealedFamily(dir, sha, {
        expectedFamily: family,
      });
      assert.equal(
        sealSha256,
        plan.families[family],
        'Prepared seal digest changed'
      );
      return {
        family,
        dir,
        seal,
        digest: sealSha256,
        ...sealedPublishBindings(family, dir),
      };
    }),
  };
}
