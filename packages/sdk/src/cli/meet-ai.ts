import { MIRA_WORKSPACE_TERMS_VERSION } from '@tuturuuu/internal-api/workspace-configs';
import { z } from 'zod';
import { parseArgs } from './args';

/** The Mira workspace terms version this CLI records, shared with Meet. */
export const MEET_AI_TERMS_VERSION = MIRA_WORKSPACE_TERMS_VERSION;

export const MEET_AI_HELP = `ttr meet ai
  status <workspace-id | room:<meeting-id>>
  fix <workspace-id | room:<meeting-id>> [--apply --confirm-adults-only]

status shows whether Mira is blocked by the workspace 18+ declaration and
current Mira terms, and whether you may fix it (owner, admin or staff).
fix is a dry run until --apply. Applying records the declaration and terms
acceptance in your own name, so it also needs --confirm-adults-only: you
confirm that everyone in the workspace is 18 or older. Every change is logged.
All commands support --json.
`;

const flagsAllowed = new Set([
  'json',
  'no-update-check',
  'apply',
  'confirm-adults-only',
]);

export type MeetAiCommand = {
  action: 'status' | 'fix';
  target: { kind: 'workspace' | 'room'; id: string };
  apply: boolean;
  confirmed: boolean;
  json: boolean;
  flags: Record<string, string | boolean>;
};

export function parseMeetAiCommand(argv: string[]): MeetAiCommand {
  const { flags, positionals } = parseArgs(argv, flagsAllowed);
  const [resource, action, target, ...extra] = positionals;
  if (resource !== 'ai' || extra.length || !target)
    throw new Error(MEET_AI_HELP);
  if (action !== 'status' && action !== 'fix') throw new Error(MEET_AI_HELP);
  for (const [flag, value] of Object.entries(flags)) {
    if (!flagsAllowed.has(flag)) throw new Error(`Unknown flag --${flag}.`);
    // These flags take no value; a captured word means a misplaced flag.
    if (value !== true && value !== 'true')
      throw new Error(`Pass --${flag} without a value, after the target.`);
  }
  const room = target.startsWith('room:');
  const id = room ? target.slice('room:'.length) : target;
  if (!z.uuid().safeParse(id).success)
    throw new Error(
      'Pass a workspace UUID or room:<meeting UUID> as the target.'
    );
  const apply = Object.hasOwn(flags, 'apply');
  const confirmed = Object.hasOwn(flags, 'confirm-adults-only');
  if (action === 'status' && (apply || confirmed))
    throw new Error('--apply and --confirm-adults-only only apply to fix.');
  if (apply && !confirmed)
    throw new Error(
      'Applying records the 18+ declaration in your name. Add --confirm-adults-only to confirm everyone in the workspace is 18 or older.'
    );
  return {
    action,
    target: { kind: room ? 'room' : 'workspace', id },
    apply,
    confirmed,
    json: Object.hasOwn(flags, 'json'),
    flags,
  };
}

type Fetch = (
  path: string,
  init?: { method?: string; body?: string; headers?: Record<string, string> }
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

const attestationSchema = z.object({
  attested: z.boolean(),
  attestedAt: z.string().nullable(),
  attestedByRole: z.enum(['owner', 'admin', 'staff']).nullable().optional(),
  canEdit: z.boolean().optional(),
  editRole: z.enum(['owner', 'admin', 'staff']).nullable().optional(),
});

const settingPath = (wsId: string) =>
  `/api/v1/workspaces/${encodeURIComponent(wsId)}/settings/mira-audience`;

async function request(
  fetchApi: Fetch,
  path: string,
  init?: Parameters<Fetch>[1]
) {
  const response = await fetchApi(path, init);
  const body = await response.json().catch(() => null);
  if (!response.ok)
    throw new Error(
      response.status === 404 || response.status === 403
        ? 'Not found, or you cannot manage Mira for it.'
        : `Meet AI request failed (HTTP ${response.status}).`
    );
  return body;
}

/** Runs a parsed command against the API and returns the report. */
export async function executeMeetAiCommand(
  command: MeetAiCommand,
  fetchApi: Fetch
) {
  const workspaceId =
    command.target.kind === 'workspace'
      ? command.target.id
      : z
          .object({ workspaceId: z.uuid() })
          .parse(
            await request(
              fetchApi,
              `/api/v1/meetings/${encodeURIComponent(command.target.id)}/mira-workspace`
            )
          ).workspaceId;
  const before = attestationSchema.parse(
    await request(fetchApi, settingPath(workspaceId))
  );
  const blocked = !before.attested;
  const report = {
    workspaceId,
    blocked,
    blocker: blocked ? ('workspace_terms' as const) : null,
    attestedAt: before.attestedAt,
    attestedByRole: before.attestedByRole ?? null,
    youMayFix: before.canEdit === true,
    yourRole: before.editRole ?? null,
  };
  if (command.action === 'status') return report;
  if (!blocked) return { ...report, fix: 'nothing_to_fix' as const };
  if (!report.youMayFix)
    throw new Error(
      'Only a workspace owner, a workspace admin or Tuturuuu staff can fix this.'
    );
  if (!command.apply)
    return {
      ...report,
      fix: 'dry_run' as const,
      wouldRecord: {
        termsVersion: MEET_AI_TERMS_VERSION,
        audience: 'adults-only',
        as: report.yourRole,
      },
      next: `Re-run with --apply --confirm-adults-only to record it in your name.`,
    };
  const after = attestationSchema.parse(
    await request(fetchApi, settingPath(workspaceId), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        attested: true,
        termsVersion: MEET_AI_TERMS_VERSION,
        confirmedByCaller: true,
      }),
    })
  );
  return {
    ...report,
    fix: after.attested ? ('applied' as const) : ('not_applied' as const),
    blocked: !after.attested,
    attestedAt: after.attestedAt,
    attestedByRole: after.attestedByRole ?? null,
  };
}

export async function runMeetAiCli(argv: string[]) {
  if (argv.length <= 1 || argv.includes('--help') || argv.includes('-h')) {
    process.stdout.write(MEET_AI_HELP);
    return;
  }
  const command = parseMeetAiCommand(argv);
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
  const config = await readCommandConfig(command.flags);
  const api = createInternalApiClient(getClient(config).getClientOptions());
  const report = await executeMeetAiCommand(command, (path, init) =>
    api.fetch(path, { cache: 'no-store', redirect: 'error', ...init })
  );
  render(report, { json: command.json });
}
