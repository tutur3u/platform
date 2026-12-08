import assert from 'node:assert/strict';
import test from 'node:test';
import {
  acceptsLeftoverChain,
  CHAIN_CHECKS,
  elementSeal,
  leftoverChainChecks,
} from './web-vinext-hosted-accept-chain.mjs';
import { sha256 } from './web-vinext-sealed-artifact.mjs';
import {
  current,
  FAMILY,
  MODULE_BYTES,
  PRIOR,
  providerFixture,
} from './web-vinext-hosted-provider.fixture.mjs';
import {
  INACTIVE_SECRETS,
  OTHER,
  REFUSED,
  serving,
} from './web-vinext-hosted-accept.fixture.mjs';
import {
  BOTTOM,
  CHAIN,
  CHAIN_WINDOW,
  chainModuleReads,
  chainProof,
  chainSeals,
  element,
  EXTRA,
  RUN_STARTED,
  SEAL_CREATED,
  TOP,
} from './web-vinext-hosted-accept-chain.fixture.mjs';

// The sealed module with exactly one byte changed, same length.
const ONE_BYTE = MODULE_BYTES.replace(';', ',');
assert.equal(ONE_BYTE.length, MODULE_BYTES.length);

const onlyFails = (checks, failing, label) => {
  for (const name of CHAIN_CHECKS)
    assert.equal(checks[name], name !== failing, `${label}: ${name}`);
  assert.equal(acceptsLeftoverChain(checks), false, label);
};

test('a named chain is accepted when every check holds', () => {
  const checks = leftoverChainChecks(chainProof());
  assert.deepEqual(Object.keys(checks), [...CHAIN_CHECKS]);
  assert.ok(CHAIN_CHECKS.every((name) => checks[name] === true));
  assert.equal(acceptsLeftoverChain(checks), true);
});

// CH-7: each case breaks exactly one check, and every other check still holds.
const SINGLE_FAULTS = {
  named: {
    'readback names another version': (v) => (v.elements[0].id = OTHER),
  },
  contiguous: {
    gap: (v) => {
      v.elements[0].number += 1;
      v.elements[1].number += 1;
      v.projected.number += 1;
    },
  },
  latest: {
    'unnamed extra above the chain': (v) =>
      v.recent.items.unshift({ id: EXTRA }),
    'unnamed extra between the chain and serving': (v) =>
      v.recent.items.splice(2, 0, { id: EXTRA }),
    'latest is not the top': (v) => (v.projected = element(EXTRA)),
    'unreadable listing': (v) => delete v.recent,
  },
  undeployed: {
    'deployed element at 0%': (v) =>
      v.history.push({
        id: OTHER,
        versions: [
          { version_id: current.id, percentage: 100 },
          { version_id: BOTTOM, percentage: 0 },
        ],
      }),
    'deployed top at 100%': (v) =>
      v.history.unshift({
        id: OTHER,
        versions: [{ version_id: TOP, percentage: 100 }],
      }),
    'no deployment history': (v) => (v.history = []),
  },
  sameUploader: {
    'foreign author': (v) => (v.elements[0].metadata.author_id = 'someone'),
    'missing author': (v) => delete v.elements[1].metadata.author_id,
  },
  settingsProjection: {
    'settings difference': (v) => (v.projections = [false, true]),
    'projection missing': (v) => (v.projections = [true]),
  },
  sealTag: {
    'wrong seal tag': (v) =>
      (v.elements[0].annotations['workers/tag'] = 'b'.repeat(64)),
  },
  buildMessage: {
    'message names another family': (v) =>
      (v.elements[1].annotations['workers/message'] =
        `vinext api-core ${v.seals[0].sha}`),
  },
  moduleBytes: {
    'one-byte module difference': (v) =>
      (v.liveModules[0]['index.mjs'] = sha256(ONE_BYTE)),
    'extra listed module': (v) => (v.liveModules[1]['chunk.js'] = sha256('')),
    'missing module': (v) => delete v.liveModules[0]._headers,
    'unread modules': (v) => delete v.liveModules,
  },
  createdInWindow: {
    'top after this run started': (v) =>
      (v.elements[1].metadata.created_on = '2026-12-08T10:00:01Z'),
    'bottom before its seal run': (v) =>
      (v.elements[0].metadata.created_on = '2026-12-07T20:33:32Z'),
    'top not after bottom': (v) =>
      (v.elements[1].metadata.created_on = v.elements[0].metadata.created_on),
    'bottom not after serving': (v) =>
      (v.current.metadata.created_on = v.elements[0].metadata.created_on),
    'unparsable time': (v) => (v.elements[0].metadata.created_on = 'soon'),
    'missing run start': (v) => delete v.runStartedAt,
  },
};

test('every chain check has single-fault cases that fail only that check', () => {
  assert.deepEqual(Object.keys(SINGLE_FAULTS), [...CHAIN_CHECKS]);
  for (const [check, cases] of Object.entries(SINGLE_FAULTS)) {
    for (const [label, edit] of Object.entries(cases)) {
      onlyFails(leftoverChainChecks(chainProof(edit)), check, label);
    }
  }
});

test('the window edges are inclusive at the seal run and the run start', () => {
  const edges = chainProof((v) => {
    v.elements[0].metadata.created_on = SEAL_CREATED;
    v.elements[1].metadata.created_on = RUN_STARTED;
  });
  assert.equal(leftoverChainChecks(edges).createdInWindow, true);
});

test('a swapped chain order or a seal that is not listed is refused', () => {
  const swapped = leftoverChainChecks(
    chainProof((v) => {
      v.chain.reverse();
      v.elements.reverse();
      v.liveModules.reverse();
    })
  );
  assert.equal(swapped.contiguous, false);
  assert.equal(swapped.latest, false);
  assert.equal(swapped.createdInWindow, false);
  assert.equal(acceptsLeftoverChain(swapped), false);
  const unlisted = leftoverChainChecks(
    chainProof((v) => {
      v.elements[0].annotations['workers/message'] =
        `vinext ${FAMILY} ${PRIOR}`;
    })
  );
  assert.equal(
    elementSeal(
      element(BOTTOM, (v) => {
        v.annotations['workers/message'] = `vinext ${FAMILY} ${PRIOR}`;
      }),
      chainSeals()
    ),
    undefined
  );
  for (const name of ['sealTag', 'buildMessage', 'moduleBytes'])
    assert.equal(unlisted[name], false, name);
  for (const edit of [
    (v) => (v.chain = [BOTTOM, TOP, EXTRA]),
    (v) => (v.chain = [BOTTOM, BOTTOM]),
    (v) => (v.chain = [current.id, TOP]),
    (v) => (v.chain = []),
    (v) => (v.seals = undefined),
  ]) {
    assert.equal(
      acceptsLeftoverChain(leftoverChainChecks(chainProof(edit))),
      false
    );
  }
});

function chainFixture(t, { edit = () => {}, reads, projected, options } = {}) {
  const bottom = element(BOTTOM);
  const top = element(TOP);
  edit({ bottom, top });
  const latest = projected ?? top;
  const fixture = providerFixture(t, {
    baseline: serving,
    projected: latest,
    workerVersions: reads ?? chainModuleReads(),
    providerOptions: {
      acceptLeftovers: { [FAMILY]: CHAIN },
      acceptWindow: CHAIN_WINDOW,
      leftoverSeals: chainSeals(),
      ...options,
    },
  });
  const listed = [latest, top, bottom]
    .filter((v, i, all) => all.findIndex((w) => w.id === v.id) === i)
    .map((v) => v.id);
  for (const map of [fixture.beforeUpload, fixture.afterUpload]) {
    map.set(`versions/${bottom.id}`, bottom);
    map.set(`versions/${top.id}`, top);
  }
  fixture.beforeUpload.set(
    'versions?per_page=3',
    fixture.versions(...listed.slice(0, 2), serving.id)
  );
  return { ...fixture, bottom, top };
}

const refusal = (fixture) =>
  fixture.provider.snapshot(fixture.target).then(
    () => assert.fail('the chain was accepted'),
    (reason) => reason
  );

test('snapshot accepts a byte-proven two-element chain and the upload follows the top', async (t) => {
  const fixture = chainFixture(t);
  const before = await fixture.provider.snapshot(fixture.target);
  assert.equal(before.latestId, TOP);
  const evidence = before.acceptedLeftover;
  assert.equal(evidence.accepted, true);
  assert.deepEqual(evidence.chain, [BOTTOM, TOP]);
  assert.equal(evidence.version, TOP);
  assert.deepEqual(evidence.seals, [
    chainSeals()[0].runId,
    chainSeals()[0].runId,
  ]);
  assert.deepEqual(
    evidence.checks,
    Object.fromEntries(CHAIN_CHECKS.map((name) => [name, true]))
  );
  assert.deepEqual(evidence.window, {
    servingCreatedOn: serving.metadata.created_on,
    createdOn: [
      fixture.bottom.metadata.created_on,
      fixture.top.metadata.created_on,
    ],
    sealRunCreatedAt: [SEAL_CREATED, SEAL_CREATED],
    runStartedAt: RUN_STARTED,
  });
  const counts = { expected: 2, live: 2, missing: 0, extra: 0, differing: 0 };
  assert.deepEqual(evidence.modules, [counts, counts]);
  assert.equal((await fixture.upload(before)).id, fixture.candidate.id);
});

test('snapshot refuses a chain whose bottom differs from its seal by one byte', async (t) => {
  const reads = chainModuleReads((id, result) => {
    if (id === BOTTOM)
      result.modules[0].content_base64 =
        Buffer.from(ONE_BYTE).toString('base64');
  });
  const error = await refusal(chainFixture(t, { reads }));
  assert.match(error.message, REFUSED);
  assert.equal(error.leftoverAcceptance.checks.moduleBytes, false);
  assert.equal(error.leftoverAcceptance.checks.sealTag, true);
  assert.equal(error.leftoverAcceptance.modules[0].differing, 1);
});

test('snapshot refuses a chain naming a version that is not present', async (t) => {
  const fixture = chainFixture(t);
  fixture.beforeUpload.delete(`versions/${BOTTOM}`);
  const error = await refusal(fixture);
  assert.match(error.message, REFUSED);
  assert.equal(error.leftoverAcceptance.checks.named, false);
  assert.equal(error.leftoverAcceptance.checks.moduleBytes, false);
});

test('snapshot refuses an unnamed version above the named chain', async (t) => {
  const extra = element(EXTRA);
  const fixture = chainFixture(t, { projected: extra });
  fixture.beforeUpload.set(
    'versions?per_page=3',
    fixture.versions(EXTRA, TOP, BOTTOM)
  );
  const error = await refusal(fixture);
  assert.equal(error.leftoverAcceptance.checks.latest, false);
  assert.equal(error.leftoverAcceptance.accepted, false);
});

test('snapshot runs assertSettingsProjection against serving for the bottom element', async (t) => {
  const error = await refusal(
    chainFixture(t, {
      edit: ({ bottom }) =>
        (bottom.resources.bindings.find(({ name }) => name === 'TOKEN').type =
          'plain_text'),
    })
  );
  assert.equal(error.leftoverAcceptance.checks.settingsProjection, false);
  assert.equal(error.leftoverAcceptance.checks.sameUploader, true);
  assert.equal(error.leftoverAcceptance.modules[0], null);
});

test('an unnamed family keeps the receipt refusal while a chain is named elsewhere', async (t) => {
  const fixture = chainFixture(t, {
    options: { acceptLeftovers: { 'api-ops': CHAIN } },
  });
  await assert.rejects(
    fixture.provider.snapshot(fixture.target),
    INACTIVE_SECRETS
  );
});

test('a chain without leftover seals stays on the single-leftover path and is refused', async (t) => {
  const error = await refusal(
    chainFixture(t, { options: { leftoverSeals: undefined } })
  );
  assert.match(error.message, REFUSED);
  assert.equal(error.leftoverAcceptance.checks.named, false);
  assert.equal(error.leftoverAcceptance.chain, undefined);
});

test('chain read failures log only a fixed category', async (t) => {
  const fixture = chainFixture(t);
  fixture.beforeUpload.delete('versions?per_page=3');
  const lines = [];
  t.mock.method(console, 'warn', (line) => lines.push(line));
  const error = await refusal(fixture);
  assert.equal(error.leftoverAcceptance.checks.latest, false);
  assert.deepEqual(lines, [
    `Vinext ${FAMILY}: leftover chain recent read unavailable (Cloudflare request transport failed)`,
  ]);
  assert.doesNotMatch(lines.join('\n'), /test-token|https?:|per_page/u);
});
