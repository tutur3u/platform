const assert = require('node:assert/strict');

const file = 'deploy-coordinator-cloudflare.yaml';
const sha = 'a'.repeat(40);
const ref = 'refs/heads/main';
const github = {
  event_name: 'workflow_dispatch',
  workflow_ref: `tutur3u/platform/.github/workflows/${file}@${ref}`,
  ref,
  sha,
};

const id = (digit) => `${digit.repeat(8)}-1234-4321-abcd-123456789abc`;
const previous = { deployment: id('1'), version: id('2') };
const claim = { deployment: id('3'), version: id('4') };
const source = 'c'.repeat(40);
const serving = ({ deployment, version }) => ({
  id: deployment,
  versions: [{ version_id: version, percentage: 100 }],
});

function fixture() {
  const env = {
    GITHUB_REPOSITORY: 'tutur3u/platform',
    GITHUB_EVENT_NAME: github.event_name,
    GITHUB_WORKFLOW_REF: github.workflow_ref,
    GITHUB_REF: ref,
    GITHUB_SHA: sha,
    GITHUB_RUN_ID: '123',
    GITHUB_RUN_ATTEMPT: '1',
    CLOUDFLARE_ACCOUNT_ID: 'e8912e2867beecc673d171907bf09649',
    PREVIOUS_DEPLOYMENT_ID: previous.deployment,
    PREVIOUS_VERSION_ID: previous.version,
  };
  const before = {
    accountId: env.CLOUDFLARE_ACCOUNT_ID,
    worker: 'tuturuuu-deploy-coordinator',
    stage: 'target',
    rollback: [serving(previous)],
  };
  return { env, before };
}

function providerFixture() {
  const { env, before } = fixture();
  const records = {};
  const writes = [];
  const history = [serving(claim), serving(previous)];
  const annotations = { 'workers/message': sha, 'workers/tag': 'dc-123-1' };
  const io = {
    sleep: async () => {},
    record: (key, value) => {
      records[key] = value;
    },
    request: async (path, body) => {
      if (body) {
        assert.deepEqual(records['restore-started'], { claim, previous });
        writes.push({ path, body });
        return { result: { id: id('5') } };
      }
      if (path === 'deployments') return { result: { deployments: history } };
      if (path === `versions/${claim.version}`)
        return { result: { id: claim.version, annotations } };
      assert.equal(path, `versions/${previous.version}`);
      return {
        result: {
          id: previous.version,
          annotations: { 'workers/message': source },
        },
      };
    },
    read: async () => ({
      deployment: id('5'),
      version: previous.version,
      source,
      message: source,
    }),
  };
  return { env, before, history, annotations, io, writes, records };
}

module.exports = {
  claim,
  file,
  fixture,
  github,
  id,
  previous,
  providerFixture,
  ref,
  serving,
  sha,
  source,
};
