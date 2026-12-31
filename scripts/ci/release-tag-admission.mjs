// Compares how a publisher's workflow at one commit treats a dispatch on `main`
// and the same dispatch on the app's release tag. A job or step that runs on
// `main` but not on the tag would be skipped, and GitHub reports skipped jobs
// as success, so the release would end without publishing.
import { execFileSync } from 'node:child_process';
import { S2_OBSERVED_CURRENT_SHA_INPUT } from './main-follow-catalog.mjs';
import expressions from './github-expression-test-helper.js';

const { evaluateExpression, renderTemplate, truthy } = expressions;
const REPOSITORY = 'tutur3u/platform';
const LOCAL_WORKFLOW = /^\.\/\.github\/workflows\/([\w-]+\.ya?ml)$/u;

/** A context whose keys are only known during the run. */
const known = (value) =>
  new Proxy(
    {},
    {
      get: (_, key) =>
        typeof key === 'symbol' || key === 'toJSON' ? undefined : value,
    }
  );

const SUCCEEDED = known({ result: 'success', outputs: known('true') });
const STEPS = known({
  outcome: 'success',
  conclusion: 'success',
  outputs: known('true'),
});
const VARS = new Proxy(
  { DEPLOY_COORDINATOR_MODE: 'enforce' },
  {
    get: (target, key) =>
      typeof key === 'symbol' ? undefined : (target[key] ?? 'enabled'),
  }
);

const inputDefaults = (trigger) =>
  Object.fromEntries(
    Object.entries(trigger?.inputs ?? {}).map(([name, input]) => [
      name,
      input?.default ?? null,
    ])
  );

const renderAll = (values, scope) =>
  Object.fromEntries(
    Object.entries(values ?? {}).map(([key, value]) => {
      if (typeof value !== 'string') return [key, value];
      // A value that is one expression keeps its type, as GitHub does.
      return /^\s*\$\{\{(?:(?!\}\})[\s\S])*\}\}\s*$/u.test(value)
        ? [key, evaluateExpression(value, scope)]
        : [key, renderTemplate(value, scope)];
    })
  );

const environment = (values, scope) =>
  Object.fromEntries(
    Object.entries(renderAll(values, scope)).map(([key, value]) => [
      key,
      String(value ?? ''),
    ])
  );

/**
 * Jobs and steps of `workflow`, and of the local workflows it calls, that run
 * for the dispatch on `main` but not on the release tag.
 */
export function releaseTagGaps({ app, sha, workflow, inputs, readWorkflow }) {
  const refs = [
    'refs/heads/main',
    `refs/tags/release/${app}/${sha.slice(0, 12)}`,
  ];
  const gaps = [];
  const visit = (file, callInputs, trigger) => {
    const source = readWorkflow(file);
    const scopes = refs.map((ref, index) => ({
      github: {
        actor: 'operator',
        event: {},
        event_name: 'workflow_dispatch',
        ref,
        ref_name: ref.replace(/^refs\/(?:heads|tags)\//u, ''),
        repository: REPOSITORY,
        run_attempt: 1,
        sha,
        workflow_ref: `${REPOSITORY}/.github/workflows/${workflow}@${ref}`,
      },
      inputs: { ...inputDefaults(source.on?.[trigger]), ...callInputs[index] },
      needs: SUCCEEDED,
      secrets: known('set'),
      steps: STEPS,
      vars: VARS,
    }));
    const runs = (condition, scope) =>
      condition === undefined || truthy(evaluateExpression(condition, scope));
    for (const [id, job] of Object.entries(source.jobs ?? {})) {
      const [onMain, onTag] = scopes.map((scope) => runs(job.if, scope));
      if (!onMain) continue;
      if (!onTag) {
        gaps.push(`${file}: ${id}`);
        continue;
      }
      const called = LOCAL_WORKFLOW.exec(job.uses ?? '')?.[1];
      if (called) {
        visit(
          called,
          scopes.map((scope) => renderAll(job.with, scope)),
          'workflow_call'
        );
        continue;
      }
      const stepScopes = scopes.map((scope) => {
        const env = environment(source.env, scope);
        return {
          ...scope,
          env: { ...env, ...environment(job.env, { ...scope, env }) },
        };
      });
      for (const [index, step] of (job.steps ?? []).entries()) {
        if (step.if === undefined) continue;
        const [stepOnMain, stepOnTag] = stepScopes.map((scope) =>
          runs(step.if, scope)
        );
        if (stepOnMain && !stepOnTag) {
          gaps.push(`${file}: ${id}: ${step.name ?? step.id ?? index}`);
        }
      }
    }
  };
  const dispatched = { ...inputs, [S2_OBSERVED_CURRENT_SHA_INPUT]: sha };
  visit(workflow, [dispatched, dispatched], 'workflow_dispatch');
  return gaps;
}

export const parseWorkflow = (source) =>
  JSON.parse(
    execFileSync(
      'bun',
      [
        '-e',
        'console.log(JSON.stringify(Bun.YAML.parse(await Bun.stdin.text())))',
      ],
      { encoding: 'utf8', input: source, maxBuffer: 16 * 1024 * 1024 }
    )
  );

/** Reads workflows as they are at `sha`; a tag start runs those files. */
export const workflowsAt = (sha, gh) => (file) => {
  const { content, encoding } = gh([
    'api',
    `repos/${REPOSITORY}/contents/.github/workflows/${file}?ref=${sha}`,
  ]);
  if (encoding !== 'base64' || !content) {
    throw new Error(`Cannot read ${file} at ${sha}`);
  }
  return parseWorkflow(Buffer.from(content, 'base64').toString('utf8'));
};
