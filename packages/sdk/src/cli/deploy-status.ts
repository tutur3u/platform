import { parseArgs } from 'node:util';
import { z } from 'zod';

const help =
  'Usage: ttr deploy status <project> [--environment production|staging|preview] [--json]';

const deployment = z.object({
  sha: z.string(),
  status: z.string(),
  reason: z.string().nullable(),
  logsUrl: z.string().nullable(),
});
const statusSchema = z.object({
  stopped: z.boolean(),
  lanes: z.array(
    z.object({
      lane: z.string(),
      held: z.boolean(),
      currentSha: z.string().nullable(),
      inFlight: deployment.nullable(),
      queuedCount: z.number().int().nonnegative(),
      queued: z.array(deployment),
      lastFailure: deployment.nullable(),
    })
  ),
});

export async function runDeployStatusCommand(
  args: string[],
  {
    env = process.env,
    request = fetch,
    write = (value: string) => process.stdout.write(value),
  } = {}
) {
  const { positionals, values } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      environment: { type: 'string', default: 'production' },
      json: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help || positionals.length === 0) {
    write(`${help}\n`);
    return;
  }
  const [command, project] = positionals;
  const environment = values.environment;
  if (
    command !== 'status' ||
    positionals.length !== 2 ||
    !project ||
    !/^[a-z0-9][a-z0-9-]{0,63}$/.test(project) ||
    !['production', 'staging', 'preview'].includes(environment)
  )
    throw new Error(help);

  const token = env.DEPLOY_COORDINATOR_OPERATOR_TOKEN?.trim();
  const actor = env.DEPLOY_COORDINATOR_OPERATOR_ACTOR?.trim();
  if (!token || !actor)
    throw new Error(
      'Set DEPLOY_COORDINATOR_OPERATOR_TOKEN and DEPLOY_COORDINATOR_OPERATOR_ACTOR.'
    );

  const origin = new URL(
    env.DEPLOY_COORDINATOR_ORIGIN ?? 'https://deploy.tuturuuu.com'
  );
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(
    origin.hostname
  );
  if (
    origin.protocol !== 'https:' &&
    !(loopback && origin.protocol === 'http:')
  )
    throw new Error('The deployment coordinator requires HTTPS.');
  const url = new URL(
    `/v1/projects/${project}/environments/${environment}/status`,
    origin.origin
  );
  const response = await request(url, {
    headers: { Authorization: `Bearer ${token}`, 'X-Deploy-Actor': actor },
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok)
    throw new Error(`Deployment coordinator returned HTTP ${response.status}.`);
  const status = statusSchema.parse(await response.json());
  if (values.json) {
    write(`${JSON.stringify({ project, environment, ...status }, null, 2)}\n`);
    return;
  }

  const lines = [
    `${project} / ${environment}${status.stopped ? ' [stopped]' : ''}`,
  ];
  if (!status.lanes.length) lines.push('No deployments recorded.');
  for (const lane of status.lanes) {
    lines.push(
      `${lane.lane}${lane.held ? ' [held]' : ''}`,
      `  Current       ${lane.currentSha ?? '—'}`,
      `  In flight     ${lane.inFlight?.sha ?? '—'}`,
      `  Queued       ${lane.queuedCount}`
    );
    for (const queued of lane.queued) lines.push(`    ${queued.sha}`);
    const failure = lane.lastFailure;
    if (failure) {
      lines.push(
        `  Last failure  ${failure.sha} ${failure.reason ?? failure.status}`
      );
      if (failure.logsUrl) lines.push(`    ${failure.logsUrl}`);
    }
  }
  write(`${lines.join('\n')}\n`);
}
