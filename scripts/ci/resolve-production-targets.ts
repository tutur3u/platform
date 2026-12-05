import { appendFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  cloudflareProductionTargets,
  type ExtraWorkspaceEdges,
  getWorkflowDecision,
  isDatabaseSchemaPath,
  isDatabaseToolingPath,
  type WorkspaceManifest,
} from '../../tuturuuu.ts';
import { productionPublicationHold } from './production-publication-policy.ts';
import {
  type ChangedFilesResult,
  resolveChangedFiles,
} from './resolve-changed-files-core.ts';
import {
  readExtraWorkspaceEdges,
  readWorkspaceManifests,
} from './workflow-config-core.ts';

const cloudflareProductionWorkflows = new Set<string>(
  cloudflareProductionTargets.map(
    ({ productionWorkflow }) => productionWorkflow
  )
);

export const MISSING_CLOUDFLARE_MARKER_REASON =
  'no successful deployment marker proves the serving baseline; commit-driven selection fails closed until a release records code plus health proof or an operator dispatches it';

type ProductionTargetDecision = {
  held?: boolean;
  changeResult: ChangedFilesResult;
  matchedPaths: string[];
  reason: string;
  shouldRun: boolean;
  workflowName: string;
};

type ResolveProductionTargetsInput = {
  eventName?: string;
  eventPath?: string;
  headSha?: string;
  refName?: string;
  packageResume?: boolean;
  expectedSha?: string;
  rootDir: string;
  targets?: readonly { productionWorkflow: string }[];
  workspaceManifests?: WorkspaceManifest[];
  extraEdges?: ExtraWorkspaceEdges | null;
};

const appPickerWorkflows = new Set([
  'apps-cloudflare.yaml',
  'calendar-cloudflare.yaml',
  'colab-cloudflare.yaml',
  'lettin-cloudflare.yaml',
  'mail-cloudflare.yaml',
  'meet-cloudflare.yaml',
  'parley-cloudflare.yaml',
  'tasks-cloudflare.yaml',
]);

export const PRODUCTION_CONTROL_PLANE_WORKFLOWS: readonly string[] = [
  'coordination-cloudflare.yaml',
  'cron-control-cloudflare.yaml',
  'deploy-coordinator-cloudflare.yaml',
  'devbox-control-cloudflare.yaml',
];

function readProtocolChange(rootDir: string): unknown {
  try {
    const input = JSON.parse(
      readFileSync(join(rootDir, '.github/production-plan.json'), 'utf8')
    );
    return input['protocol-change'];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

function readProductionPush(
  input: Pick<
    ResolveProductionTargetsInput,
    'eventPath' | 'headSha' | 'rootDir'
  >
) {
  return resolveChangedFiles({
    ...input,
    eventName: 'push',
    workflowName: 'vercel-production.yaml',
  });
}

function isDatabaseToolingOnlyPush(files: string[]) {
  return (
    files.some(isDatabaseToolingPath) &&
    files.every(
      (path) =>
        isDatabaseToolingPath(path) ||
        path.startsWith('apps/docs/') ||
        path.startsWith('docs-internal/') ||
        path.startsWith('plugins/tuturuuu/skills/') ||
        path === 'scripts/run-script-tests.js'
    )
  );
}

function appendGithubOutput(output: Record<string, string>) {
  const githubOutput = process.env.GITHUB_OUTPUT;

  if (!githubOutput) {
    return;
  }

  appendFileSync(
    githubOutput,
    `${Object.entries(output)
      .map(([key, value]) => `${key}=${value}`)
      .join('\n')}\n`
  );
}

export function appendStepSummary(
  decisions: ProductionTargetDecision[],
  summaryPath?: string
) {
  if (!summaryPath) {
    return;
  }

  const rows = decisions.map(
    ({ changeResult, held, reason, shouldRun, workflowName }) =>
      `| \`${workflowName}\` | ${held ? 'Held' : shouldRun ? 'Deploy' : 'Skip'} | ${changeResult.source} | ${reason.replaceAll('|', '\\|')} |`
  );

  appendFileSync(
    summaryPath,
    [
      '## Production deployment plan: Cloudflare',
      '',
      '| Workflow | Decision | Baseline | Reason |',
      '| --- | --- | --- | --- |',
      ...rows,
      '',
    ].join('\n')
  );
}

export async function resolveProductionTargets({
  eventName = process.env.GITHUB_EVENT_NAME,
  eventPath,
  headSha = process.env.GITHUB_SHA,
  refName = process.env.GITHUB_REF_NAME,
  packageResume = false,
  expectedSha,
  rootDir,
  targets = cloudflareProductionTargets,
  workspaceManifests = readWorkspaceManifests(rootDir),
  extraEdges = readExtraWorkspaceEdges(rootDir),
}: ResolveProductionTargetsInput): Promise<ProductionTargetDecision[]> {
  // Only exact-production package recovery keeps commit-driven selection.
  // Ordinary operator dispatch still intentionally selects every enabled app.
  if (
    packageResume &&
    (eventName !== 'workflow_dispatch' ||
      refName !== 'production' ||
      !/^[a-f0-9]{40}$/.test(expectedSha ?? '') ||
      expectedSha !== headSha)
  ) {
    throw new Error(
      'Package recovery requires the exact production dispatch SHA'
    );
  }
  const selectionEvent = packageResume ? 'push' : eventName;
  return Promise.all(
    targets.map(async ({ productionWorkflow }) => {
      // The planner publishes without an operator, so an exempt app is held.
      const hold = productionPublicationHold(productionWorkflow, {
        automatic: true,
      });
      if (hold) {
        return {
          held: true,
          changeResult: {
            available: false,
            files: [],
            source: 'publication-hold',
          },
          matchedPaths: [],
          reason: hold,
          shouldRun: false,
          workflowName: productionWorkflow,
        };
      }
      const commitDriven = selectionEvent === 'push';
      let changeResult = await resolveChangedFiles({
        requireExplicitDeployment: packageResume,
        eventName: selectionEvent,
        eventPath,
        headSha,
        refName,
        rootDir,
        workflowName: productionWorkflow,
      });
      // Tasks serves on its Worker. The production push can establish that
      // its inputs changed while the publisher bootstraps the serving marker.
      if (
        commitDriven &&
        !packageResume &&
        productionWorkflow === 'tasks-cloudflare.yaml' &&
        !changeResult.available &&
        changeResult.source !== 'git-diff-error'
      ) {
        const push = await readProductionPush({ eventPath, headSha, rootDir });
        if (
          push.available &&
          push.source === 'push-compare' &&
          push.headSha === headSha
        )
          changeResult = push;
      }
      if (
        commitDriven &&
        !packageResume &&
        cloudflareProductionWorkflows.has(productionWorkflow) &&
        !changeResult.available &&
        changeResult.source === 'deployment-marker-unavailable'
      ) {
        return {
          held: true,
          changeResult,
          matchedPaths: [],
          reason: MISSING_CLOUDFLARE_MARKER_REASON,
          shouldRun: false,
          workflowName: productionWorkflow,
        };
      }
      // A known empty range has no deployment inputs to publish.
      if (
        commitDriven &&
        changeResult.available &&
        changeResult.files.length === 0
      ) {
        return {
          changeResult,
          matchedPaths: [],
          reason: 'successful deployment marker already covers the target SHA',
          shouldRun: false,
          workflowName: productionWorkflow,
        };
      }
      const decision = getWorkflowDecision({
        changedFiles: changeResult.available ? changeResult.files : null,
        eventName: selectionEvent,
        extraEdges,
        workflowName: productionWorkflow,
        workspaceManifests,
      });

      return {
        changeResult,
        ...decision,
        workflowName: productionWorkflow,
      };
    })
  );
}

export async function resolveProductionPlan(
  input: ResolveProductionTargetsInput
) {
  const protocolChange = readProtocolChange(input.rootDir);
  if (
    protocolChange !== undefined &&
    protocolChange !== 'control-plane-first'
  ) {
    throw new Error('Invalid protocol-change in .github/production-plan.json');
  }
  const decisions = await resolveProductionTargets(input);
  const selected = decisions.filter(({ shouldRun }) => shouldRun);
  const controlPlane = selected.filter(({ workflowName }) =>
    PRODUCTION_CONTROL_PLANE_WORKFLOWS.includes(workflowName)
  );
  // The Web job verifies the serving version and does not publish a Worker.
  if (
    protocolChange === 'control-plane-first' &&
    controlPlane.length > 0 &&
    controlPlane.length < selected.length
  ) {
    throw new Error(
      'protocol-change: control-plane-first requires a control-plane-only production round before publishing apps'
    );
  }
  const event = input.eventName ?? process.env.GITHUB_EVENT_NAME;
  if (event !== 'push') return { decisions, verifyWeb: true };

  const { eventPath, headSha, rootDir, refName } = input;
  const push = await readProductionPush({ eventPath, headSha, rootDir });
  if (
    !push.available ||
    push.source !== 'push-compare' ||
    push.headSha !== (headSha ?? process.env.GITHUB_SHA) ||
    !isDatabaseToolingOnlyPush(push.files) ||
    decisions.some(
      ({ shouldRun, workflowName }) =>
        shouldRun && appPickerWorkflows.has(workflowName)
    )
  ) {
    return { decisions, verifyWeb: true };
  }

  const pendingDatabase = await resolveChangedFiles({
    eventName: 'workflow_run',
    headSha,
    refName,
    requireDeploymentRange: true,
    rootDir,
    workflowName: 'supabase-production.yaml',
  });
  return {
    decisions,
    verifyWeb:
      !pendingDatabase.available ||
      pendingDatabase.files.some(isDatabaseSchemaPath),
  };
}

async function main() {
  const summaryPathIndex = process.argv.indexOf('--step-summary');
  const summaryPath =
    summaryPathIndex >= 0 ? process.argv[summaryPathIndex + 1] : undefined;
  const resumeIndex = process.argv.indexOf('--package-resume');
  const expectedShaIndex = process.argv.indexOf('--expected-sha');
  const { decisions, verifyWeb } = await resolveProductionPlan({
    packageResume: resumeIndex >= 0 && process.argv[resumeIndex + 1] === 'true',
    expectedSha:
      expectedShaIndex >= 0 ? process.argv[expectedShaIndex + 1] : undefined,
    rootDir: process.cwd(),
  });
  const workflows = decisions
    .filter(({ shouldRun }) => shouldRun)
    .map(({ workflowName }) => workflowName);

  for (const decision of decisions) {
    console.log(
      `${decision.held ? 'held' : decision.shouldRun ? 'select' : 'skip'} ${decision.workflowName}: ${decision.reason} (${decision.changeResult.source})`
    );
  }

  console.log(`Selected ${workflows.length} production workflow(s).`);
  appendGithubOutput({
    verify_web: String(verifyWeb),
    workflow_count: String(workflows.length),
    workflows_json: JSON.stringify(workflows),
  });
  appendStepSummary(decisions, summaryPath);
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
