import {
  createEventRoom,
  eventRoomSlug,
  updateEventRoom,
} from '@tuturuuu/utils/meet-event-room-contract';
import { getFlag, isDryRun, parseArgs, parseCsv } from './args';

const path = '/api/v1/admin/meet/event-rooms';
const commonFlags = ['json', 'no-update-check'];
const createFlags = [
  'title',
  'workspace',
  'host-ids',
  'access',
  'short-slug',
  'short-link-mode',
  'settings',
];
const roomFlags = new Set([...commonFlags, ...createFlags, 'after', 'dry-run']);

export const MEET_ROOMS_HELP = `ttr meet rooms
  list [--after <cursor>]
  create <slug> --workspace <wsId> --title <title> --host-ids <uuid,...> [--access <mode>]
    [--short-slug <alias>] [--short-link-mode ensure|adopt] [--settings <json>]
  update <slug> --settings <json>
  archive <slug>
ttr meet ai status|fix <workspace-id | room:<meeting-id>>

All commands support --json. Mutations support --dry-run; ttr meet ai fix
is a dry run until --apply.
`;

function parseSettings(value: string | undefined): unknown {
  if (!value) return {};
  try {
    return JSON.parse(value);
  } catch {
    throw new Error('--settings must be a JSON object.');
  }
}

export function parseMeetRoomsCommand(argv: string[]) {
  const { flags, positionals } = parseArgs(argv, roomFlags);
  const [resource, action = 'list', slug, ...extra] = positionals;
  if (
    resource !== 'rooms' ||
    extra.length ||
    !['list', 'create', 'update', 'archive'].includes(action) ||
    (action === 'list'
      ? slug !== undefined
      : !eventRoomSlug.safeParse(slug).success)
  )
    throw new Error(MEET_ROOMS_HELP);

  const allowedFlags = [
    ...commonFlags,
    ...(action === 'list' ? ['after'] : ['dry-run']),
  ];
  if (action === 'create') allowedFlags.push(...createFlags);
  if (action === 'update') allowedFlags.push('settings');
  for (const [flag, value] of Object.entries(flags)) {
    if (!allowedFlags.includes(flag))
      throw new Error(`Unknown flag --${flag}.`);
    if (
      !['json', 'no-update-check', 'dry-run'].includes(flag) &&
      value === true
    )
      throw new Error(`Pass a value for --${flag}.`);
  }

  const dryRun = isDryRun(flags);
  const query = dryRun ? { dryRun: '1' } : undefined;
  const settings = parseSettings(getFlag(flags, 'settings'));
  const json = flags.json === true;
  if (action === 'list')
    return {
      path,
      method: 'GET',
      query: { after: getFlag(flags, 'after') },
      json,
      flags,
    };
  if (action === 'archive')
    return {
      path: `${path}/${slug}/archive`,
      method: 'POST',
      query,
      json,
      flags,
    };
  if (action === 'update')
    return {
      path: `${path}/${slug}`,
      method: 'PATCH',
      query,
      json,
      flags,
      body: updateEventRoom.parse(settings),
    };

  if (!settings || typeof settings !== 'object' || Array.isArray(settings))
    throw new Error('--settings must be a JSON object.');
  const wsId = getFlag(flags, 'workspace');
  if (!wsId) throw new Error('Pass a workspace UUID with --workspace.');
  const input = createEventRoom.parse({
    ...settings,
    slug,
    wsId,
    title: getFlag(flags, 'title'),
    hostIds: parseCsv(getFlag(flags, 'host-ids')),
    accessMode: getFlag(flags, 'access'),
    shortSlug: getFlag(flags, 'short-slug'),
    shortLinkMode: getFlag(flags, 'short-link-mode'),
  });
  return { path, method: 'POST', query, json, flags, body: input };
}

export async function runMeetRoomsCli(argv: string[]) {
  if (argv[0] === 'help' && argv[1] === 'meet' && argv[2] === 'ai')
    return import('./meet-ai.js').then(({ runMeetAiCli }) =>
      runMeetAiCli(['ai', '--help'])
    );
  if (argv[1] === 'ai')
    return import('./meet-ai.js').then(({ runMeetAiCli }) =>
      runMeetAiCli(argv.slice(1))
    );
  if (
    argv[0] === 'help' ||
    argv.length === 1 ||
    argv.includes('--help') ||
    argv.includes('-h')
  ) {
    process.stdout.write(MEET_ROOMS_HELP);
    return;
  }
  const input = parseMeetRoomsCommand(argv.slice(1));
  const [
    { createInternalApiClient },
    { getClient },
    { readCommandConfig },
    { render },
  ] = await Promise.all([
    import('@tuturuuu/internal-api/client'),
    import('./account-group.js'),
    import('./command-config.js'),
    import('./render.js'),
  ]);

  const config = await readCommandConfig(input.flags);
  const api = createInternalApiClient(getClient(config).getClientOptions());
  const response = await api.fetch(input.path, {
    cache: 'no-store',
    method: input.method,
    query: input.query,
    redirect: 'error',
    ...(input.body
      ? {
          body: JSON.stringify(input.body),
          headers: { 'Content-Type': 'application/json' },
        }
      : {}),
  });
  const body: unknown = await response
    .json()
    .catch(() => ({ error: 'invalid_response' }));
  if (!response.ok && !input.json) {
    const code =
      body && typeof body === 'object' && 'error' in body ? body.error : null;
    throw new Error(
      `Event room request failed (HTTP ${response.status}${typeof code === 'string' ? `, ${code}` : ''}).`
    );
  }
  render(body, { json: input.json });
  if (!response.ok) process.exitCode = 1;
}
