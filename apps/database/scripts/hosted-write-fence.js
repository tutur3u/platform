/** Recognize repository commands before handing arguments to Supabase CLI 3.3. */
const HOSTED_FLAGS = ['--remote', '--linked', '--project-ref', '--db-url'];
const VALUE_FLAGS = new Set([
  '--agent',
  '--cache-control',
  '--completions',
  '--content-type',
  '--db-url',
  '--diff-engine',
  '--dns-resolver',
  '--exclude',
  '--file',
  '--jobs',
  '--lang',
  '--log-level',
  '--network-id',
  '--output',
  '--output-format',
  '--password',
  '--profile',
  '--project-id',
  '--project-ref',
  '--schema',
  '--stack',
  '--status',
  '--workdir',
  '-f',
  '-j',
  '-o',
  '-p',
  '-s',
  '-x',
]);
const READ_ONLY = new Set([
  'status',
  'db advisors',
  'db diff',
  'db dump',
  'db lint',
  'migration fetch',
  'migration list',
  'projects list',
  'storage ls',
]);
const LOCAL_DEFAULTS = new Set([
  'services',
  'start',
  'stop',
  'db reset',
  'functions serve',
  'migration new',
  'migration up',
  'test db',
]);
const EXPLICIT_LOCAL = new Set([
  'db pull',
  'db push',
  'db query',
  'migration down',
  'migration repair',
  'migration squash',
  'storage cp',
  'storage mv',
  'storage rm',
]);
const TYPEGEN_LANGUAGES = new Set(['typescript', 'go', 'swift', 'python']);

function isEnabled(flags, name) {
  const values = flags.get(name);
  return values?.length === 1 && (values[0] === true || values[0] === 'true');
}

export function allowedSupabaseArgs(argv) {
  if (
    argv.length === 1 &&
    ['-h', '--help', '-v', '--version'].includes(argv[0])
  ) {
    return argv;
  }

  const flags = new Map();
  const positionals = [];
  let localIndex = -1;
  for (let i = 0; i < argv.length; i++) {
    const argument = argv[i];
    if (!argument.startsWith('-')) {
      positionals.push(argument);
      continue;
    }
    if (argument === '--') return null;
    const separator = argument.indexOf('=');
    const name = separator === -1 ? argument : argument.slice(0, separator);
    if (name !== name.toLowerCase()) return null;
    const value = separator === -1 ? true : argument.slice(separator + 1);
    flags.set(name, [...(flags.get(name) ?? []), value]);
    if (name === '--local') localIndex = i;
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

  if (flags.has('--wizard')) return null;
  const hosted = HOSTED_FLAGS.some((flag) => flags.has(flag));
  const local = isEnabled(flags, '--local');
  if (localIndex !== -1 && (!local || hosted)) return null;
  const [group, command, language] = positionals;
  const key = [group === 'migrations' ? 'migration' : group, command]
    .filter(Boolean)
    .join(' ');

  // The link command reads project metadata and records the link locally.
  if (group === 'link' && positionals.length <= 2 && !local) return argv;
  const genTypes =
    key === 'gen types' &&
    (positionals.length === 2 ||
      (positionals.length === 3 && TYPEGEN_LANGUAGES.has(language)));
  const declarativePull =
    key === 'db pull' &&
    positionals.length === 2 &&
    isEnabled(flags, '--declarative');
  const readOnly =
    READ_ONLY.has(key) &&
    (positionals.length <= 2 ||
      (key === 'storage ls' && positionals.length === 3));
  const allowed =
    readOnly ||
    genTypes ||
    declarativePull ||
    (!hosted &&
      (LOCAL_DEFAULTS.has(key) || (local && EXPLICIT_LOCAL.has(key))));
  if (!allowed) return null;

  // CLI 3.3 selects its local target when --remote is absent.
  return localIndex === -1 ? argv : argv.filter((_, i) => i !== localIndex);
}

export const HOSTED_WRITE_REFUSAL =
  'Refused: the repository wrapper permits only listed commands for the selected target. Use the gated production migration workflow for schema changes.';
