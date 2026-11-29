import { createInternalApiClient } from '@tuturuuu/internal-api/client';
import { type FlagValue, getFlag, isDryRun, parseArgs } from './args';
import { readCommandConfig } from './command-config';
import type { CliConfig } from './config';
import { getClient } from './account-group';
import { render } from './render';

export const AI_MODELS_HELP = `ttr ai models
  list [--q <text>] [--limit <1-100>] [--after <id>]
  show <id>
  sync
  enable <id> | disable <id>
  set-default <id> [--plan <tier> | --global]
  link-plan <id> --plan <tier> | unlink-plan <id> --plan <tier>
  stop | resume
  All commands support --json. All mutations support --dry-run.
`;

const PATH = '/api/v1/admin/ai-model-catalog';
const READS = new Set(['list', 'show']);
const MODEL_MUTATIONS = new Set([
  'enable',
  'disable',
  'set-default',
  'link-plan',
  'unlink-plan',
]);
const SYNC_MUTATIONS = new Set(['sync', 'stop', 'resume']);
const TIERS = new Set(['FREE', 'PLUS', 'PRO', 'MAX', 'ULTRA', 'ENTERPRISE']);

export function parseAiModelCommand(
  positionals: string[],
  flags: Record<string, FlagValue>
) {
  const [resource, action = 'list', id, ...rest] = positionals;
  const reads = READS.has(action);
  if (
    resource !== 'models' ||
    rest.length ||
    (!reads && !MODEL_MUTATIONS.has(action) && !SYNC_MUTATIONS.has(action))
  )
    throw new Error(AI_MODELS_HELP);

  const acceptsId = action === 'show' || MODEL_MUTATIONS.has(action);
  if (
    acceptsId !== Boolean(id) ||
    (id &&
      (id.length > 200 ||
        !/^[A-Za-z0-9][A-Za-z0-9_.-]*\/[A-Za-z0-9][A-Za-z0-9_.:/-]*$/u.test(
          id
        )))
  )
    throw new Error('Use a model ID in provider/model format.');

  const allowed = ['json', 'no-update-check'];
  if (action === 'list') allowed.push('q', 'after', 'limit');
  if (!reads) allowed.push('dry-run');
  if (action === 'set-default') allowed.push('plan', 'global');
  if (action === 'link-plan' || action === 'unlink-plan') allowed.push('plan');
  for (const flag of Object.keys(flags))
    if (!allowed.includes(flag)) throw new Error(`Unknown flag --${flag}.`);

  if (action === 'list') {
    const q = getFlag(flags, 'q');
    const after = getFlag(flags, 'after');
    const limit = getFlag(flags, 'limit');
    if (
      flags.q === true ||
      flags.after === true ||
      (flags.limit !== undefined &&
        (!/^\d+$/u.test(limit ?? '') ||
          Number(limit) < 1 ||
          Number(limit) > 100))
    )
      throw new Error(
        'Pass a value for --q or --after and a limit from 1 to 100.'
      );
    return { query: { q, after, limit } };
  }
  if (action === 'show') return { query: { id } };

  const tier = getFlag(flags, 'plan')?.toUpperCase();
  if (
    (flags.plan !== undefined && (!tier || !TIERS.has(tier))) ||
    (!tier && (action === 'link-plan' || action === 'unlink-plan'))
  )
    throw new Error('Pass --plan FREE, PLUS, PRO, MAX, ULTRA, or ENTERPRISE.');
  if (flags.global !== undefined && (flags.global !== true || tier))
    throw new Error('Use either --global or --plan for set-default.');
  return { body: { action, id, tier, dryRun: isDryRun(flags) } };
}

export async function runAiModelsCommand(
  config: CliConfig,
  positionals: string[],
  flags: Record<string, FlagValue>
) {
  const input = parseAiModelCommand(positionals, flags);
  const api = createInternalApiClient(getClient(config).getClientOptions());
  const response = await api.fetch(
    PATH,
    input.body
      ? {
          method: 'POST',
          redirect: 'error',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(input.body),
        }
      : { cache: 'no-store', redirect: 'error', query: input.query }
  );
  const payload: unknown = await response
    .json()
    .catch(() => ({ error: 'invalid_response' }));
  if (!response.ok && flags.json !== true) {
    const code =
      payload && typeof payload === 'object'
        ? (Reflect.get(payload, 'error') ?? Reflect.get(payload, 'status'))
        : undefined;
    throw new Error(
      `AI model catalog request failed (HTTP ${response.status}${typeof code === 'string' ? `, ${code}` : ''}).`
    );
  }
  render(payload, { json: flags.json === true });
  if (!response.ok) process.exitCode = 1;
}

export async function runAiModelsCli(argv: string[]) {
  const { flags, positionals } = parseArgs(argv.slice(1));
  if (
    argv[0] === 'help' ||
    argv.includes('-h') ||
    flags.help === true ||
    positionals[0] === 'help' ||
    positionals[1] === 'help' ||
    positionals.length === 0
  ) {
    process.stdout.write(AI_MODELS_HELP);
    return;
  }
  return runAiModelsCommand(await readCommandConfig(flags), positionals, flags);
}
