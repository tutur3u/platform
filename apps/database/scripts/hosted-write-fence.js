/** Select hosted mutations before invoking the pinned CLI. */
const PRODUCTION_WORKFLOW =
  'tutur3u/platform/.github/workflows/supabase-production.yaml@refs/heads/production';

const HOSTED_FLAGS = ['--remote', '--linked', '--project-ref', '--db-url'];
const VALUE_FLAGS = new Set([
  '--agent',
  '--completions',
  '--db-url',
  '--dns-resolver',
  '--file',
  '--lang',
  '--log-level',
  '--network-id',
  '--output',
  '--output-format',
  '--password',
  '--profile',
  '--project-ref',
  '--schema',
  '--stack',
  '--status',
  '--workdir',
  '-f',
  '-o',
  '-p',
  '-s',
]);
const READ_ONLY_DB_COMMANDS = new Set(['diff', 'dump', 'lint', 'advisors']);
// Supabase CLI 3.3.0 accepts both spellings in its migration command group.
const MIGRATION_GROUPS = new Set(['migration', 'migrations']);
const TYPEGEN_LANGUAGES = new Set(['typescript', 'go', 'swift', 'python']);
function isEnabled(flags, name) {
  const values = flags.get(name);
  return values?.length === 1 && (values[0] === true || values[0] === 'true');
}

function isReadOnly(positionals, flags) {
  const [group, command, language] = positionals;
  if (positionals.length === 1) return group === 'status';
  if (group === 'gen' && command === 'types') {
    return (
      positionals.length === 2 ||
      (positionals.length === 3 && TYPEGEN_LANGUAGES.has(language))
    );
  }
  if (positionals.length !== 2) return false;
  if (MIGRATION_GROUPS.has(group))
    return command === 'list' || command === 'fetch';
  if (group !== 'db') return false;
  // Ordinary db pull records the generated migration in the selected database.
  return (
    READ_ONLY_DB_COMMANDS.has(command) ||
    (command === 'pull' && isEnabled(flags, '--declarative'))
  );
}

function inspectCommand(argv) {
  const flags = new Map();
  const positionals = [];
  for (let i = 0; i < argv.length; i++) {
    const argument = argv[i];
    if (!argument.startsWith('-')) {
      positionals.push(argument);
      continue;
    }
    const separator = argument.indexOf('=');
    const name = separator === -1 ? argument : argument.slice(0, separator);
    const value = separator === -1 ? true : argument.slice(separator + 1);
    flags.set(name, [...(flags.get(name) ?? []), value]);
    const next = argv[i + 1];
    if (
      separator === -1 &&
      next &&
      !next.startsWith('-') &&
      (VALUE_FLAGS.has(name) ||
        (name === '--remote' && positionals.length >= 2))
    ) {
      i++;
    }
  }

  const [group, command] = positionals;
  const push = group === 'db' && command === 'push';
  const hosted = HOSTED_FLAGS.some((flag) => flags.has(flag))
    ? !isReadOnly(positionals, flags)
    : push && !isEnabled(flags, '--local');
  return { hosted, push };
}

export function isHostedSchemaWrite(argv) {
  return inspectCommand(argv).hosted;
}

export function canRunSupabase(argv, env) {
  const { hosted, push } = inspectCommand(argv);
  if (!hosted) return true;
  return (
    push &&
    env.GITHUB_ACTIONS === 'true' &&
    env.GITHUB_WORKFLOW_REF === PRODUCTION_WORKFLOW
  );
}

export const HOSTED_WRITE_REFUSAL =
  'Refused: hosted Supabase writes require the gated production migration workflow and its credentials.';
