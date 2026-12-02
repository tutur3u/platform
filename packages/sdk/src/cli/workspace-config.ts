import {
  createInternalApiClient,
  encodePathSegment,
  type InternalApiClientOptions,
} from '@tuturuuu/internal-api/client';
import { z } from 'zod';
import { type FlagValue, getFlag, isDryRun } from './args';

/** On/off settings the CLI may change, with the value an unset one has. */
const SETTINGS = new Map([
  ['INVOICE_HIDE_BLOCKED_GROUP_MEMBERS_FOR_PENDING', 'false'],
]);

const configSchema = z.object({ value: z.string().nullable() });

export interface WorkspaceConfigCliOptions {
  client: () => InternalApiClientOptions;
  flags: Record<string, FlagValue>;
  json: boolean;
  /** Positionals after `workspaces`: ['config', action, key, value]. */
  positionals: string[];
  write?: (text: string) => void;
}

const configPath = (wsId: string, key: string) =>
  `/api/v1/workspaces/${encodePathSegment(wsId)}/settings/${encodePathSegment(key)}`;

type Api = ReturnType<typeof createInternalApiClient>;

function failure(status: number) {
  return new Error(
    status === 401 || status === 403
      ? 'Not found, or you cannot manage this workspace’s settings.'
      : `Workspace setting request failed (HTTP ${status}).`
  );
}

async function readValue(api: Api, wsId: string, key: string) {
  const response = await api.fetch(configPath(wsId, key), {
    cache: 'no-store',
    redirect: 'error',
  });
  // The route answers 404 for a setting that has never been saved.
  if (response.status === 404) return null;
  if (!response.ok) throw failure(response.status);
  return configSchema.parse(await response.json()).value;
}

export async function runWorkspaceConfigCommand(
  options: WorkspaceConfigCliOptions
) {
  const { flags, json, positionals } = options;
  const write =
    options.write ?? ((text: string) => void process.stdout.write(text));
  const [, action, key, value, ...extra] = positionals;
  if (!action) return write(workspaceConfigHelp());
  if (action !== 'get' && action !== 'set')
    throw new Error(
      'Unknown workspaces config command. See `ttr workspaces config --help`.'
    );
  const defaultValue = SETTINGS.get(key ?? '');
  if (!key || defaultValue === undefined)
    throw new Error(`Pass one of: ${[...SETTINGS.keys()].join(', ')}.`);
  if (action === 'get' ? value !== undefined : extra.length)
    throw new Error(workspaceConfigHelp());
  if (action === 'set' && value !== 'true' && value !== 'false')
    throw new Error('Pass the new value as true or false.');
  const workspace = z.uuid().safeParse(getFlag(flags, 'workspace'));
  if (!workspace.success) throw new Error('Pass --workspace <workspace UUID>.');
  const workspaceId = workspace.data.toLowerCase();

  const emit = (report: Record<string, unknown>, human: string) =>
    write(json ? `${JSON.stringify(report, null, 2)}\n` : `${human}\n`);
  const dryRun = isDryRun(flags);
  if (
    action === 'set' &&
    getFlag(flags, 'confirm')?.toLowerCase() !== workspaceId
  )
    throw new Error(
      `Type the exact workspace UUID in --confirm ${workspaceId}.`
    );

  const api = createInternalApiClient(options.client());
  const stored = await readValue(api, workspaceId, key);
  const before = stored ?? defaultValue;
  const report = { workspaceId, key, stored, value: before };
  if (action === 'get')
    return emit(
      { ...report, defaultValue },
      `${key} = ${before}${stored === null ? ' (default)' : ''}`
    );
  if (stored === value)
    return emit(
      { ...report, status: 'unchanged' },
      `${key} is already ${value}; nothing changed.`
    );
  const body = { value };
  if (dryRun)
    return emit(
      {
        ...report,
        dryRun: true,
        request: { method: 'PUT', path: configPath(workspaceId, key), body },
      },
      `Dry run: would set ${key} from ${before} to ${value}. Nothing was sent.`
    );
  const response = await api.fetch(configPath(workspaceId, key), {
    method: 'PUT',
    redirect: 'error',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw failure(response.status);
  const saved = await readValue(api, workspaceId, key);
  if (saved !== value)
    throw new Error(
      `The server accepted the change but ${key} reads ${saved ?? 'unset'}. Check it before retrying.`
    );
  emit(
    { workspaceId, key, status: 'updated', previous: stored, value },
    `Set ${key} from ${before} to ${value}.`
  );
}

export function workspaceConfigHelp() {
  return `Workspace settings (permission manage_workspace_settings in that workspace)

  ttr workspaces config get <setting> --workspace <uuid> [--json]
  ttr workspaces config set <setting> <true|false> --workspace <uuid>
      --confirm <workspace uuid> [--dry-run] [--json]

Settings:
  INVOICE_HIDE_BLOCKED_GROUP_MEMBERS_FOR_PENDING  (default false)
      Also hide the other pending invoices of members of groups excluded from
      pending invoices, except members of guest courses that are published or
      have lessons or tests.

set reads the setting back after saving. --dry-run only reads.
`;
}
