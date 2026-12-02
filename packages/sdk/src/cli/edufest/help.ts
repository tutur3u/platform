import { EDUFEST_COMMANDS } from './catalog';

const MARK = {
  live: '',
  allowlist: ' [relay pending]',
  pending: ' [server pending]',
} as const;

function commandLines(group?: string) {
  return EDUFEST_COMMANDS.filter(
    (command) => !group || command.group === group
  ).map((command) => {
    const head = `${command.group} ${command.action}${command.usage ? ` ${command.usage}` : ''}`;
    const kind = command.write
      ? command.write.destructive
        ? ' (destructive)'
        : ' (change)'
      : '';
    return `  ${head.padEnd(46)} ${command.summary}${kind}${MARK[command.availability]}`;
  });
}

const OPTIONS = [
  '  --target local|rehearsal|production  where to act (default local; TTR_EDUFEST_TARGET)',
  '  --base-url <origin>                  override the local or rehearsal admin origin',
  '  --json                               machine-readable output',
  '  --reason "<why>"                     required on every change; written to the audit',
  '  --dry-run                            show exactly what would be sent, send nothing',
  '  --yes                                skip the typed confirmation for destructive changes',
  '  --confirm-production                 required for any change on production',
  '  --request-id <uuid>                  retry a change idempotently with its original id',
];

export function edufestHelp(group?: string) {
  const groups = new Set(EDUFEST_COMMANDS.map((command) => command.group));
  if (group && group !== 'commands' && groups.has(group))
    return [
      `ttr edufest ${group}`,
      '',
      ...commandLines(group),
      '',
      'Options:',
      ...OPTIONS,
      '',
    ].join('\n');
  return [
    'ttr edufest - EduFest event-day control and monitoring',
    '',
    'Session:',
    '  login | logout | whoami                        sign in through ieeai.net admin (organisers with platform admin)',
    '',
    'Monitoring:',
    '  status [--watch] [--interval <s>] [--json]     one-screen health with anomaly checks (exit 4 on critical)',
    '  incident start <title> | note <text> | end [summary] | export [--id <id>] [--audit]',
    '  commands [--json]                              every command with its server action and availability',
    '',
    'Commands:',
    ...commandLines(),
    '',
    '[relay pending]: the Hall implements it; ieeai-admin does not relay it yet.',
    '[server pending]: needs a Hall endpoint from another lane; exits 3 until deployed.',
    '',
    'Options:',
    ...OPTIONS,
    '',
  ].join('\n');
}
