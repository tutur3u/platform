// The keeper's exemption from the publication registries holds only while
// the policy refuses every widening of the workflow.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const {
  assertReleaseTipKeeperCannotPublish,
} = require('./release-tip-keeper-policy');
const { readWorkflow, workflowsDir } = require('./workflow-yaml-test-helper');

const FILE = 'release-tip-keeper.yaml';
const source = fs.readFileSync(path.join(workflowsDir, FILE), 'utf8');
const workflow = readWorkflow(FILE);
const keep = (w) => w.jobs.keep;
const step = (w, name) => keep(w).steps.find((item) => item.name === name);
const CHECKOUT = 'Check out keeper';
const RERUN = "Rerun the candidate's cancelled gates";
const dropTerm = (term) => (w) => {
  keep(w).if = String(keep(w).if).replace(`${term} &&`, '');
};

test('the release tip keeper workflow passes its policy', () => {
  assertReleaseTipKeeperCannotPublish(workflow, source);
});

test('every widening of the keeper workflow is refused', () => {
  const mutations = {
    'an extra uses step': (w) =>
      keep(w).steps.splice(3, 0, {
        name: 'Dispatch',
        if: "steps.trigger.outputs.trusted == 'true'",
        uses: 'actions/github-script@ed597411d8f924073f98dfc5c65a23a2325f34cd',
        with: { script: 'github.rest.actions.createWorkflowDispatch()' },
      }),
    'an extra run step': (w) =>
      keep(w).steps.push({ name: 'More', run: 'gh workflow run x.yaml' }),
    'checkout of the triggering SHA': (w) => {
      step(w, CHECKOUT).with.ref = '${{ steps.trigger.outputs.head_sha }}';
    },
    'checkout that keeps credentials': (w) => {
      delete step(w, CHECKOUT).with['persist-credentials'];
    },
    'full checkout': (w) => {
      delete step(w, CHECKOUT).with['sparse-checkout'];
    },
    'checkout without the trust gate': (w) => {
      delete step(w, CHECKOUT).if;
    },
    'another checkout action': (w) => {
      step(w, CHECKOUT).uses = 'actions/checkout@v4';
    },
    'rerun step without the trust gate': (w) => {
      delete step(w, RERUN).if;
    },
    'rerun step running another script': (w) => {
      step(w, RERUN).run = 'node scripts/ci/release-tip-keeper.mjs --dispatch';
    },
    'rerun step with an extra env value': (w) => {
      step(w, RERUN).env.EXTRA = '${{ github.event.workflow_run.head_sha }}';
    },
    'job if without the conclusion': dropTerm(
      "github.event.workflow_run.conclusion == 'cancelled'"
    ),
    'job if without the event': dropTerm(
      "github.event.workflow_run.event == 'push'"
    ),
    'job if without the attempt': dropTerm(
      'github.event.workflow_run.run_attempt == 1'
    ),
    'job if without the branch': dropTerm(
      "github.event.workflow_run.head_branch == 'main'"
    ),
    'job if widened with or': (w) => {
      keep(w).if = `${keep(w).if} || github.event_name == 'workflow_dispatch'`;
    },
    'write permission on contents': (w) => {
      keep(w).permissions.contents = 'write';
    },
    'an id-token permission': (w) => {
      keep(w).permissions['id-token'] = 'write';
    },
    'workflow-level permissions': (w) => {
      w.permissions = { actions: 'write' };
    },
    'a dispatch trigger': (w) => {
      w.on.workflow_dispatch = null;
    },
    'another upstream workflow': (w) => {
      w.on.workflow_run.workflows.push('Web Production');
    },
    'a cancelling concurrency group': (w) => {
      w.concurrency['cancel-in-progress'] = true;
    },
    'a widened producer': (w) => {
      keep(w).steps[0].env.TRUSTED_PRODUCERS = keep(
        w
      ).steps[0].env.TRUSTED_PRODUCERS.replace(
        'oxc-check.yaml 410245051 main push cancelled',
        'oxc-check.yaml 410245051 main push,pull_request cancelled'
      );
    },
    'an interpolated trust step': (w) => {
      keep(w).steps[0].run +=
        '\necho ${{ github.event.workflow_run.head_sha }}';
    },
    'a second job': (w) => {
      w.jobs.extra = { 'runs-on': 'ubuntu-latest', steps: [] };
    },
    'a self-hosted runner': (w) => {
      keep(w)['runs-on'] = 'self-hosted';
    },
    'an environment': (w) => {
      keep(w).environment = 'production';
    },
    'a longer timeout': (w) => {
      keep(w)['timeout-minutes'] = 60;
    },
  };
  for (const [label, mutate] of Object.entries(mutations)) {
    const mutated = structuredClone(workflow);
    mutate(mutated);
    assert.throws(
      () => assertReleaseTipKeeperCannotPublish(mutated, source),
      assert.AssertionError,
      label
    );
  }
});

test('secret and environment references in the source are refused', () => {
  for (const [label, text] of [
    ['dot secret', 'X: ${{ secrets.GH_PAT }}'],
    ['bracket secret', "X: ${{ secrets['CLOUDFLARE_API_TOKEN'] }}"],
    ['all secrets', 'X: ${{ toJSON(secrets) }}'],
    ['inherited secrets', '    secrets: inherit'],
    ['upper-case secrets', 'X: ${{ SECRETS.GH_PAT }}'],
    ['environment', '    environment: production'],
  ]) {
    assert.throws(
      () =>
        assertReleaseTipKeeperCannotPublish(workflow, `${source}\n${text}\n`),
      assert.AssertionError,
      label
    );
  }
});
