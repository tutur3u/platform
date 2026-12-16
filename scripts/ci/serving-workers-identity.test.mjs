import assert from 'node:assert/strict';
import test from 'node:test';
import { harness, LIVE, servingOnly, SHA } from './serving-workers.fixture.mjs';
import {
  buildIdentityProblem,
  publicationRun,
} from './serving-workers-identity.mjs';
import { publish } from './serving-workers.mjs';

const TAG = `release/learn/${SHA.slice(0, 12)}`;
const onMain = (ancestor, descendant) =>
  ancestor === SHA && descendant === 'refs/remotes/origin/main';
const release = {
  app: 'learn',
  sha: SHA,
  ref: `refs/tags/${TAG}`,
  event: 'workflow_dispatch',
  admitted: true,
  isAncestor: onMain,
};
const identity = (refName, overrides = {}) =>
  buildIdentityProblem(JSON.stringify({ environment: 'production', refName }), {
    ...release,
    ...overrides,
  });

test('a release-tag build is accepted only for its own admitted tag dispatch', () => {
  assert.equal(identity(TAG), undefined);
  assert.equal(identity('main', { ref: 'refs/heads/main' }), undefined);
});

test('a release-tag refName fails closed without every binding', () => {
  const refused = [
    ['no release context', TAG, null],
    ['another app', TAG, { app: 'teach' }],
    ['another SHA', TAG, { sha: LIVE }],
    ['a malformed SHA', TAG, { sha: SHA.slice(0, 39), isAncestor: () => true }],
    ['another tag build', `release/teach/${SHA.slice(0, 12)}`, {}],
    ['a local build on the tag', 'local', {}],
    ['the main ref', TAG, { ref: 'refs/heads/main' }],
    ['a branch with the tag name', TAG, { ref: `refs/heads/${TAG}` }],
    ['a pull request', TAG, { event: 'pull_request' }],
    ['a push', TAG, { event: 'push' }],
    ['an unadmitted publish', TAG, { admitted: false }],
    ['a truthy non-boolean admission', TAG, { admitted: 'true' }],
    ['a source off origin/main', TAG, { isAncestor: () => false }],
    ['no ancestry check', TAG, { isAncestor: undefined }],
    ['a release-please tag', `learn-v1.2.3`, { ref: 'refs/tags/learn-v1.2.3' }],
    [
      'a longer SHA prefix',
      `release/learn/${SHA.slice(0, 13)}`,
      {
        ref: `refs/tags/release/learn/${SHA.slice(0, 13)}`,
      },
    ],
    [
      'a nested scope',
      `release/learn/x/${SHA.slice(0, 12)}`,
      {
        ref: `refs/tags/release/learn/x/${SHA.slice(0, 12)}`,
      },
    ],
  ];
  for (const [label, refName, overrides] of refused) {
    const problem =
      overrides === null
        ? buildIdentityProblem(
            JSON.stringify({ environment: 'production', refName })
          )
        : identity(refName, overrides);
    assert.match(problem ?? '', /build-info refName is /, label);
  }
});

test('the ancestry check reads the fetched origin/main for the source SHA', () => {
  const calls = [];
  identity(TAG, {
    isAncestor: (...args) => {
      calls.push(args);
      return true;
    },
  });
  assert.deepEqual(calls, [[SHA, 'refs/remotes/origin/main']]);
});

test('a tag-dispatched candidate publishes after an admitted release', async () => {
  const { state, out, options } = harness({
    candidateInfo: { environment: 'production', refName: TAG },
  });
  const receipt = await publish('learn', SHA, out, {
    ...options,
    isAncestor: (ancestor, descendant) =>
      onMain(ancestor, descendant) || (ancestor === LIVE && descendant === SHA),
    checkAdmission: async () => {},
    run: {
      id: '1',
      attempt: '1',
      event: 'workflow_dispatch',
      ref: release.ref,
    },
  });
  assert.equal(receipt.outcome, 'published');
  assert.equal(receipt.run.ref, release.ref);
  assert.notDeepEqual(state.deployment.versions, servingOnly);
});

test('a tag-built candidate is refused outside an admitted tag dispatch and serving is restored', async () => {
  const runAs = (event) => ({ id: '1', attempt: '1', event, ref: release.ref });
  const variants = [
    ['unadmitted', { run: runAs('workflow_dispatch') }],
    ['push', { run: runAs('push'), checkAdmission: async () => {} }],
  ];
  for (const [label, overrides] of variants) {
    const { state, out, options } = harness({
      candidateInfo: { environment: 'production', refName: TAG },
    });
    await assert.rejects(
      publish('learn', SHA, out, {
        ...options,
        isAncestor: () => true,
        ...overrides,
      }),
      /build-info refName is release\/learn\//,
      label
    );
    assert.deepEqual(state.deployment.versions, servingOnly, label);
  }
});

test('the publication run carries the dispatch ref', () => {
  assert.deepEqual(
    publicationRun({
      GITHUB_RUN_ID: '9',
      GITHUB_RUN_ATTEMPT: '2',
      GITHUB_EVENT_NAME: 'workflow_dispatch',
      GITHUB_REF: release.ref,
    }),
    { id: '9', attempt: '2', event: 'workflow_dispatch', ref: release.ref }
  );
  assert.deepEqual(publicationRun({}), {
    id: null,
    attempt: null,
    event: null,
    ref: null,
  });
});
