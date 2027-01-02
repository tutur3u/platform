const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');

function readWorkflow(name) {
  return JSON.parse(
    execFileSync(
      'ruby',
      [
        '-e',
        "require 'yaml'; require 'json'; data = YAML.load_file(ARGV.fetch(0)); data['on'] = data.delete(true) if data.key?(true); puts JSON.generate(data)",
        path.resolve(__dirname, '../../.github/workflows', name),
      ],
      { encoding: 'utf8' }
    )
  );
}

const ci = readWorkflow('discord-python-ci.yml');
const modal = readWorkflow('discord-modal-deploy.yml');

test('Python jobs pin immutable installers and preserve locked cache inputs', () => {
  let installerCount = 0;
  for (const job of Object.values(ci.jobs)) {
    const installer = job.steps?.find((step) =>
      step.uses?.startsWith('astral-sh/setup-uv@')
    );
    if (!installer) continue;
    installerCount += 1;
    assert.match(installer.uses, /^astral-sh\/setup-uv@[0-9a-f]{40}$/);
    assert.equal(installer.with['enable-cache'], true);
    assert.equal(
      installer.with['save-cache'],
      "${{ github.ref == 'refs/heads/main' }}"
    );
    assert.equal(installer.with['prune-cache'], true);
    assert.equal(
      installer.with['cache-dependency-glob'],
      'apps/discord/uv.lock'
    );
    assert.equal(job.defaults.run['working-directory'], './apps/discord');
    assert.ok(job.steps.some((step) => step.run === 'uv sync --locked'));
  }
  assert.equal(installerCount, 7);
});

test('the audit covers the locked packages and its result counts', () => {
  const { security } = ci.jobs;
  assert.equal(security['continue-on-error'], undefined);
  const audit = security.steps.find((step) => /pip-audit/.test(step.run));
  assert.equal(audit.if, undefined);
  assert.equal(audit['continue-on-error'], undefined);

  // Stand-ins: uv writes the list, uvx answers like pip-audit.
  const run = (exported, auditStatus) => {
    const folder = mkdtempSync(path.join(tmpdir(), 'discord-audit-'));
    try {
      const tool = (name, body) =>
        writeFileSync(path.join(folder, name), `#!/bin/bash\n${body}\n`, {
          mode: 0o755,
        });
      tool(
        'uv',
        `[[ "$*" == "export --locked --all-groups "* ]] || exit 9
printf '%s\\n' "$EXPORTED" > "\${@: -1}"`
      );
      tool(
        'uvx',
        `[[ "$*" == "pip-audit=="*" --strict "*"--requirement $RUNNER_TEMP/"* ]] || exit 9
exit "$AUDIT_STATUS"`
      );
      return spawnSync('bash', ['-e', '-c', audit.run], {
        // With a socket as stdin, bash reads ~/.bashrc, which may change PATH.
        stdio: 'ignore',
        env: {
          PATH: `${folder}:${process.env.PATH}`,
          RUNNER_TEMP: folder,
          EXPORTED: exported,
          AUDIT_STATUS: String(auditStatus),
        },
      }).status;
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  };
  assert.equal(run('modal==1.0.0', 0), 0);
  assert.equal(run('modal==1.0.0', 1), 1);
  assert.notEqual(run('', 0), 0);
});

// The deploy job holds the Modal tokens, so it installs without the uv
// cache that the CI test job saves.
test('workflow-run deployment installs without the uv cache', () => {
  assert.deepEqual(modal.on.workflow_run.types, ['completed']);
  const installer = modal.jobs.deploy.steps.find((step) =>
    step.uses?.startsWith('astral-sh/setup-uv@')
  );
  assert.match(installer.uses, /^astral-sh\/setup-uv@[0-9a-f]{40}$/);
  assert.equal(installer.with['enable-cache'], false);
});

test('Modal deployment retains trusted main completion and exact checkout', () => {
  assert.deepEqual(modal.permissions, { contents: 'read' });
  assert.deepEqual(modal.on.workflow_run.workflows, ['Discord Python CI']);
  assert.match(modal.jobs.trigger.if, /workflow_run\.conclusion == 'success'/);
  assert.match(modal.jobs.trigger.if, /workflow_run\.head_branch == 'main'/);
  // The deploy job only starts after the exact trigger proof succeeded.
  assert.equal(modal.jobs.deploy.needs, 'trigger');
  assert.equal(modal.jobs.deploy.if, "needs.trigger.outputs.trusted == 'true'");
  const checkout = modal.jobs.deploy.steps.find((step) =>
    step.uses?.startsWith('actions/checkout@')
  );
  // The deploy job re-proves the trigger itself (a re-run of only this job
  // must not reuse an earlier check) and checks out that verified SHA.
  assert.equal(modal.jobs.deploy.steps[0].id, 'trigger');
  assert.match(
    checkout.with.ref,
    /^\$\{\{ steps\.trigger\.outputs\.head_sha \}\}$/
  );
  assert.ok(
    modal.jobs.deploy.steps.some((step) => step.run === 'uv sync --locked')
  );
});
