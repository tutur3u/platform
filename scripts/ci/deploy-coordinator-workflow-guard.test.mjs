import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { scanWorkflow, steps } from './deploy-coordinator-workflow-guard.mjs';
import { PROJECTS } from '../../apps/deploy-coordinator/src/projects.ts';

const WORKFLOWS = new URL('../../.github/workflows/', import.meta.url);
const read = (file) => readFileSync(new URL(file, WORKFLOWS), 'utf8');
const rules = (text) => [...new Set(scanWorkflow(text).map((v) => v.rule))];

const coordinator = (phase, extra = '', iff = '') =>
  `      - name: coordinator ${phase}
${iff ? `        if: ${iff}\n` : ''}        uses: ./.github/actions/deploy-coordinator
        with:
          phase: ${phase}
          mode: \${{ vars.DEPLOY_COORDINATOR_MODE || 'enforce' }}
          origin: \${{ vars.DEPLOY_COORDINATOR_ORIGIN }}
${phase === 'begin' ? '          break-glass: ${{ vars.DEPLOY_COORDINATOR_BREAK_GLASS }}\n' : ''}          project: demo
          environment: production
${extra}`;

const workflow = (...parts) =>
  ['jobs:', '  publish:', '    steps:', ...parts].join('\n');

const GOOD = workflow(
  coordinator('begin'),
  `      - name: publish
        if: steps.coordinator.outputs.publish == 'true'
        run: publish-tool deploy
`,
  coordinator('finish', '', 'always()')
);

describe('deploy coordinator workflow structure guard', () => {
  it('finds the steps of a workflow', () => {
    assert.equal(steps(GOOD).length, 3);
  });

  it('accepts a fail-closed publisher', () => {
    assert.deepEqual(scanWorkflow(GOOD), []);
  });

  it('ignores workflows that do not use the coordinator', () => {
    assert.deepEqual(
      scanWorkflow(
        workflow(
          `      - run: echo hi\n        if: steps.x.outputs.publish != 'false'\n`
        )
      ),
      []
    );
  });

  // Every rule is exercised against a fixture that breaks only that rule.
  const BROKEN = {
    'mode-gated': GOOD.replace(
      '        uses: ./.github/actions/deploy-coordinator\n        with:\n          phase: begin',
      "        if: vars.DEPLOY_COORDINATOR_MODE == 'enforce'\n        uses: ./.github/actions/deploy-coordinator\n        with:\n          phase: begin"
    ),
    'publish-negative': GOOD.replace("publish == 'true'", "publish != 'false'"),
    'mode-empty': GOOD.replace(
      "mode: ${{ vars.DEPLOY_COORDINATOR_MODE || 'enforce' }}",
      'mode: ${{ vars.DEPLOY_COORDINATOR_MODE }}'
    ),
    'hardcoded-observe': GOOD.replace(
      "mode: ${{ vars.DEPLOY_COORDINATOR_MODE || 'enforce' }}",
      'mode: observe'
    ),
    'observe-default': GOOD.replace("|| 'enforce' }}", "|| 'observe' }}"),
    'swallowed-read': workflow(
      coordinator('begin'),
      `      - name: Capture the rollback target
        run: |
          previous=$(publish-tool deployments list | head -1) || true
`
    ),
    'no-break-glass': GOOD.replace(
      '          break-glass: ${{ vars.DEPLOY_COORDINATOR_BREAK_GLASS }}\n',
      ''
    ),
    'environment-missing': GOOD.replace(
      '          environment: production\n',
      ''
    ),
  };

  const RULE_OF = { 'observe-default': 'hardcoded-observe' };
  for (const [name, text] of Object.entries(BROKEN))
    it(`flags ${name}`, () => {
      const rule = RULE_OF[name] ?? name;
      assert.ok(
        rules(text).includes(rule),
        `${rule} not flagged: ${JSON.stringify(scanWorkflow(text))}`
      );
    });

  it('flags empty or unsupported environment inputs and accepts staging, preview and expressions', () => {
    for (const bad of ["''", '""', 'prod', '']) {
      const broken = GOOD.replace(
        'environment: production',
        `environment: ${bad}`
      );
      assert.ok(
        rules(broken).includes('environment-missing'),
        `${JSON.stringify(bad)} not flagged`
      );
    }
    for (const ok of ['staging', 'preview', '${{ inputs.environment }}']) {
      const valid = GOOD.replace(
        '          break-glass: ${{ vars.DEPLOY_COORDINATOR_BREAK_GLASS }}\n',
        ''
      ).replaceAll('environment: production', `environment: ${ok}`);
      assert.deepEqual(scanWorkflow(valid), [], ok);
    }
  });

  it('flags continue-on-error on a begin or check step but not on finish', () => {
    const withContinue = (phase) =>
      GOOD.replace(
        `      - name: coordinator ${phase}\n`,
        `      - name: coordinator ${phase}\n        continue-on-error: true\n`
      );
    assert.ok(rules(withContinue('begin')).includes('hardcoded-observe'));
    assert.deepEqual(rules(withContinue('finish')), []);
  });

  it('flags every swallowing form of a rollback-target read', () => {
    for (const tail of ['|| true', '|| echo none', '|| :', '|| { echo none; }'])
      assert.ok(
        rules(
          workflow(
            coordinator('begin'),
            `      - name: Read the prior version\n        run: prior_version=$(publish-tool versions list) ${tail}\n`
          )
        ).includes('swallowed-read'),
        tail
      );
    assert.deepEqual(
      rules(
        workflow(
          coordinator('begin'),
          `      - name: Read the prior version\n        run: prior_version=$(publish-tool versions list) || { echo failed; exit 1; }\n`
        )
      ),
      []
    );
  });

  // The real workflows: a mutation that restores any bypass must be flagged.
  const MUTANTS = [
    [
      'tasks-cloudflare.yaml',
      '        id: coordinator\n',
      "        id: coordinator\n        if: vars.DEPLOY_COORDINATOR_MODE == 'enforce'\n",
      'mode-gated',
    ],
    [
      'tasks-cloudflare.yaml',
      "steps.coordinator.outputs.publish == 'true'",
      "steps.coordinator.outputs.publish != 'false'",
      'publish-negative',
    ],
    [
      'tasks-cloudflare.yaml',
      "mode: ${{ vars.DEPLOY_COORDINATOR_MODE || 'enforce' }}",
      'mode: ${{ vars.DEPLOY_COORDINATOR_MODE }}',
      'mode-empty',
    ],
    [
      'supabase-production.yaml',
      "mode: ${{ vars.DEPLOY_COORDINATOR_MODE || 'enforce' }}",
      'mode: observe',
      'hardcoded-observe',
    ],
    [
      'mobile-deploy-stores.yaml',
      "mode: ${{ vars.DEPLOY_COORDINATOR_MODE || 'enforce' }}",
      'mode: observe',
      'hardcoded-observe',
    ],
    [
      'colab-cloudflare.yaml',
      '          environment: production\n',
      '',
      'environment-missing',
    ],
  ];

  for (const [file, from, to, rule] of MUTANTS)
    it(`flags ${rule} restored in ${file}`, () => {
      const text = read(file);
      assert.ok(text.includes(from), `mutation target missing in ${file}`);
      assert.ok(
        rules(text.replace(from, to)).includes(rule),
        `${rule} not flagged`
      );
    });

  it('flags colab-cloudflare.yaml when every coordinator step omits environment', () => {
    const mutated = read('colab-cloudflare.yaml').replaceAll(
      '          environment: production\n',
      ''
    );
    const missing = scanWorkflow(mutated).filter(
      (v) => v.rule === 'environment-missing'
    );
    assert.equal(missing.length, 3);
  });

  // Every production publisher the catalog lists runs the coordinator, so the
  // scan below cannot pass by finding no workflow to scan.
  const scanned = readdirSync(WORKFLOWS)
    .filter((file) => /\.ya?ml$/.test(file))
    .filter((file) =>
      read(file).includes('uses: ./.github/actions/deploy-coordinator')
    );

  it('scans every catalog production publisher', () => {
    const publishers = new Set(
      PROJECTS.filter((project) => !project.externalRepository).flatMap(
        (project) =>
          project.workflows.production.map((rule) =>
            typeof rule === 'string' ? rule : rule.reusable
          )
      )
    );
    for (const file of publishers)
      assert.ok(scanned.includes(file), `${file} is not scanned`);
    assert.ok(scanned.length >= 20, `only ${scanned.length} workflows scanned`);
  });

  it('has no production publisher that skips or bypasses the coordinator', () => {
    const offenders = scanned.flatMap((file) =>
      scanWorkflow(read(file)).map(
        (violation) => `${file}:${violation.line} ${violation.rule}`
      )
    );
    assert.deepEqual(offenders, []);
  });
});
