import { basename, join } from 'node:path';
import { parseDurationSeconds } from './devbox-duration';
import {
  commandCwd,
  isHeavyCommand,
  limitCommand,
  realExecutable,
  trivialExecutable,
} from './resources-command';
import {
  defaultResourceConfig,
  laneResourceConfig,
  maxResourceLanes,
  nestedResourceSettings,
  readResourceConfig,
  resourceEnvironment,
  resourceHome,
  resourceLanes,
  resourceScope,
} from './resources-config';
import {
  bandedDiskAdmission,
  bypassDiskBlocked,
  diskAdmission,
} from './resources-disk-admission';
import { diskCommandOptions, runDiskCommand } from './resources-disk-command';
import {
  diskGate,
  resourceDiskEnvironment,
  resourceDiskFloorGiB,
} from './resources-disk-gate';
import {
  defaultResourcePriority,
  resolveTicketPriority,
} from './resources-priority';
import {
  hasResourceOwner,
  queuedResourceCommand,
  spawnResourceCommand,
} from './resources-queue';
import { installedResourceShims } from './resources-setup';
import { nestedOwner } from './resources-slots';
import {
  planTurboSummary,
  reportTurboSummary,
  snapshotTurboSummaries,
} from './resources-turbo-summary';

import { runResourceAdmin } from './resources-admin';
import {
  DiskOverrideDenied,
  diskOverrideAllowed,
} from './resources-disk-override';
import { offloadRun, resourcesOffloadStatus } from './resources-offload';

export { offloadRun };

export function resourcesHelp() {
  return `ttr resources — keep concurrent local work responsive\n
Usage: ttr resources <setup|status|disk|reclaim|monitor|run|hosts|enable|disable|uninstall> [options]

  setup --root <path>     opt in a project and its Git worktrees (repeat --root)
  status [--json]         show capacity, owners (command, age, CPU), waiters, idle warnings
  reclaim [--apply]      preview dead slots; apply backs up receipts and clears slots
  disk [--on|--off]      let low disk slow heavy jobs down instead of refusing them
  monitor --seconds 60   capture memory/process samples every 5 seconds (JSONL)
  run -- COMMAND ARGS    queue any finite command; explicit setup required
  offload [--json]       local saturation plus trusted devbox runner eligibility
  hosts [--json|--simulate] multi-host budgets, reservations, offline dry run
  enable | disable       toggle automatic admission for future commands
  uninstall              remove owned shell hooks/shims; preserve backups

Setup options:
  --shell zsh|bash|none   shell hooks; defaults to the current shell
  --lanes <1..${maxResourceLanes}>         base lanes; default 1, change only when idle
  --max-lanes <1..${maxResourceLanes}>     burst ceiling; default base, change only when idle
  --workers <1..64>       Vitest/Cargo workers; default adapts to RAM and CPUs
  --turbo <1..64>         Turbo task concurrency, split across lanes; default 1
  --force                permit cross-install replacement only after draining
  --dry-run              inspect the setup plan without writing files
  --json                 machine-readable setup/status output
Run option: --ignore-pressure skips only pressure admission for a deliberate small job.
Run option: --priority <release-train|urgent|normal|background> sets queue priority
(default: TTR_RESOURCES_PRIORITY for urgent/normal/background, else normal).
release-train requires an explicit --priority release-train flag and is advisory
(no further caller guard). Shims ignore TTR_RESOURCES_PRIORITY and queue as normal.
Order is release-train, urgent, normal, then background, with FIFO order inside
each effective class. Bounded aging comes solely from config.json priorityAging
(defaults: background->normal after 30m, normal->urgent after 60m, capped at urgent).
The admission floor defaults to 50 GiB (TTR_RESOURCES_MIN_FREE_GIB).
On macOS the default gate uses important-usage capacity when available.
Keep at least 15 GiB physically free. Set TTR_RESOURCES_WRITE_GIB to your
estimated writes to require that much plus 13 GiB, with a 15 GiB minimum.
Explicit storage thresholds and disk bands continue to use physical space.
Heavy commands exit 75 when the disk holding their cwd is critical (below
the admission byte floor or 5% free inodes; explicit storage percentage floors apply) and print the top
\`ttr storage suggest\` actions. Recover space with \`ttr storage prune\` or
route the work to a devbox with --offload auto.
With ttr resources disk --on this machine slows down instead: from 35 GiB free
jobs run as usual, between 15 and 35 GiB one heavy job runs at a time at low
priority, and below 15 GiB heavy jobs wait and start by themselves at 18 GiB.
status shows a waiting job, its reason and when it gives up (exit 75, after 4h).
Set other levels with --bands FULL,LOW,RESUME and --max-wait 4h. An explicit
TTR_STORAGE_RECOVER_FREE replaces RESUME. Nothing is deleted automatically.
Run options: --tokens N and --memory-gib N declare this job's worker tokens and
memory under a cross-project budget (default: inferred from the tool).
Run option: --offload auto|<runner-id> runs the exact pushed commit on a fresh,
attested trusted-development devbox runner (ttr box) when local lanes are
saturated (auto) or always (runner id). Dirty or unpushed trees are refused and
no local environment is sent. --timeout <30s|10m|2h> bounds it (default 30m).
ttr resources offload [--runner <id>] [--json] explains eligibility (blockedBy).
Run option: --host auto [--dry-run] chooses once (Studios, Linux, local), then
queues only when all eligible hosts are full (shortest estimated wait). No daemon or registry activation. Ineligible hosts fail closed.
--hosts admits across hosts.json hosts (weighted light/heavy slots,
per-host budgets); off unless an operator installs hosts.json. Jobs are heavy
unless --class light is given.
Run option: --requires ios|macos|flutter|web|rust|docker|supabase (repeatable) restricts
placement to declared host capabilities. Direct Apple/Flutter/Rust/Docker tools
and known repository script names infer requirements automatically. Ambiguous
heavy scripts need explicit --requires for auto placement. Runner dispatch
requires hosts.json hubHostname to match this machine (the M4 hub).

One base lane is the default; opt in to burst lanes only after an idle migration.
Burst admission requires normal memory pressure and low CPU load, and stays
under a host lane ceiling (RAM/4 GiB, CPUs-2, at most ${maxResourceLanes}). Each lane gets at
least one worker and at most its share of the configured worker totals.
All lanes share one per-user priority queue (FIFO within each effective class). Out-of-range config values are clamped
with a warning; an unreadable config makes shims run commands unmanaged.
Commands inside an admitted job (TTR_RESOURCES_ADMITTED, or a process-tree
ancestor holding a lane) run immediately instead of queueing again.
Only read-only system tools (cat, echo...) skip the queue; ls, git and runtimes queue.
Turbo, Vitest and Cargo get bounded concurrency (Turbo 1 unless --turbo). Commands
outside those projects are unchanged. Running processes are never interrupted.
macOS/Linux supported. Shell hooks cover new shells, not existing processes.
TTR_RESOURCES_BYPASS=1 skips queueing and worker limits. Disk policy still applies.
Use TTR_RESOURCES_HOME to select a separate config/queue (primarily for tests).

Examples:
  ttr resources setup --root ~/code/project --shell zsh
  ttr resources run -- bun run test
  ttr resources run --priority urgent -- bun run test
  ttr resources run -- bun run build
  ttr resources status --json

For remote validation use ttr box run --runner <remote-id> -- COMMAND.
Verify that the runner is on another machine; local CI runners still use RAM.
`;
}

export async function runResourcesCommand(argv: string[]) {
  try {
    await dispatchResourcesCommand(argv);
  } catch (error) {
    if (!(error instanceof DiskOverrideDenied)) throw error;
    process.stderr.write(`[ttr resources] ${error.message}\n`);
    process.exitCode = 2;
  }
}

async function dispatchResourcesCommand(argv: string[]) {
  const divider = argv.indexOf('--');
  const options = divider < 0 ? argv : argv.slice(0, divider);
  const action = options[0] || 'status';
  if (
    options.includes('--help') ||
    options.includes('-h') ||
    action === 'help'
  ) {
    process.stdout.write(resourcesHelp());
    return;
  }
  const explicitDiskOverride = options
    .slice(action === 'shim' ? 2 : 1)
    .includes('--ignore-disk');
  const auditArgs = ['resources', ...argv];
  if (action === 'run' || action === 'shim')
    await diskOverrideAllowed(process.env, explicitDiskOverride, auditArgs);
  const allowed: Record<string, string[]> = {
    run: [
      '--ignore-pressure',
      '--ignore-disk',
      '--priority',
      '--offload',
      '--timeout',
      '--hosts',
      '--host',
      '--dry-run',
      '--class',
      '--requires',
      '--tokens',
      '--memory-gib',
    ],
    hosts: ['--json', '--simulate'],
    disk: diskCommandOptions,
    offload: ['--json', '--runner'],
    shim: ['--ignore-disk'],
    status: ['--json'],
    reclaim: ['--apply'],
    monitor: ['--seconds'],
    enable: [],
    disable: [],
    uninstall: [],
  };
  if (action !== 'setup' && allowed[action]) {
    const start = action === 'shim' ? 2 : 1;
    for (let i = start; i < options.length; i++) {
      const option = options[i]!;
      if (option === '--no-update-check') continue;
      if (action === 'run' && option.startsWith('--priority=')) {
        if (!option.slice('--priority='.length))
          throw new Error('Missing value for --priority.');
        continue;
      }
      if (!allowed[action]!.includes(option))
        throw new Error(`Unknown ${action} option: ${option}`);
      if (
        [
          '--priority',
          '--seconds',
          '--bands',
          '--max-wait',
          '--offload',
          '--host',
          '--timeout',
          '--runner',
          '--class',
          '--requires',
          '--tokens',
          '--memory-gib',
        ].includes(option)
      ) {
        const value = options[++i];
        if (!value || value.startsWith('--'))
          throw new Error(`Missing value for ${option}.`);
      }
    }
  }
  const home = resourceHome();
  if (action === 'run' || action === 'shim') {
    const shim = action === 'shim';
    // Shims ignore TTR_RESOURCES_PRIORITY so ambient shell values cannot
    // elevate or break wrapped tools; explicit `run` validates strictly.
    const priority = shim
      ? defaultResourcePriority
      : resolveTicketPriority(priorityOptionValue(options), process.env);
    const automatic = optionValue(options, '--host');
    if (automatic !== undefined && automatic !== 'auto')
      throw new Error(
        '--host must be auto; configure eligible hosts in hosts.json.'
      );
    const multiHost = options.includes('--hosts') || automatic === 'auto';
    const dryRun = options.includes('--dry-run');
    if (dryRun && !multiHost)
      throw new Error('--dry-run requires --host auto or --hosts.');
    const command = divider < 0 ? [] : argv.slice(divider + 1);
    const name = shim ? options[1] : command.shift();
    if (!name) throw new Error('Use ttr resources run -- COMMAND [ARGS...].');
    const requestedFloor = process.env.TTR_RESOURCES_MIN_FREE_GIB;
    const activeBands = multiHost
      ? undefined
      : (await readResourceConfig(home).catch(() => undefined))?.diskBands;
    const shellEnv = await resourceDiskEnvironment(
      { ...process.env },
      auditArgs,
      activeBands?.lowGiB
    );
    if (explicitDiskOverride) shellEnv.TTR_RESOURCES_IGNORE_DISK = '1';
    const bypass = shellEnv.TTR_RESOURCES_BYPASS === '1';
    // An unreadable config is reported below; until then the fixed floor holds.
    const bypassBands = bypass ? activeBands : undefined;
    const trusted =
      !shim && bypassBands ? trivialExecutable(name, shellEnv) : undefined;
    if (
      bypass &&
      (await bypassDiskBlocked(
        commandCwd(command),
        shellEnv,
        auditArgs,
        bypassBands && {
          disk: { bands: bypassBands, home },
          heavy: shim ? isHeavyCommand(name, command) : !trusted,
        }
      ))
    ) {
      process.exitCode = 75;
      return;
    }
    const real = realExecutable(name, join(home, 'bin'));
    let config: Awaited<ReturnType<typeof readResourceConfig>>;
    try {
      config = await readResourceConfig(home);
    } catch (error) {
      // One bad config must not brick every tool behind the shared shims.
      if (!shim) throw error;
      process.stderr.write(
        `[ttr resources] ${error instanceof Error ? error.message : String(error)} Running ${basename(name)} without resource admission.\n`
      );
      process.exitCode = await spawnResourceCommand(real, command, shellEnv);
      return;
    }
    const enabled =
      !bypass &&
      (!shim ||
        (config?.enabled && resourceScope(config, commandCwd(command))) ||
        (shim && (await hasResourceOwner(home))));
    const total = config || defaultResourceConfig();
    const caps = enabled ? laneResourceConfig(total) : total;
    const parent = enabled ? await nestedOwner(home) : undefined;
    if (automatic === 'auto' && !enabled)
      throw new Error(
        'Multi-host placement requires resource admission; remove TTR_RESOURCES_BYPASS.'
      );
    if (dryRun && parent)
      throw new Error('Run placement dry-run outside an admitted job.');
    const settings = nestedResourceSettings(caps, parent);
    const args = enabled
      ? limitCommand(basename(name), command, settings)
      : command;
    const env = enabled ? resourceEnvironment(settings, shellEnv) : shellEnv;
    // Classify on the child's environment and spawn exactly the canonical
    // executable that was validated, never the swappable original name.
    const trivial = enabled && !shim ? trivialExecutable(name, env) : trusted;
    const queued =
      enabled &&
      (multiHost ||
        (shim ? isHeavyCommand(name, command) : trivial === undefined));
    if (enabled && !shim && multiHost) {
      const { assertNestedHostRequirements, hostsRequirements } =
        await import('./resources-hosts-requirements.js');
      const requires = hostsRequirements(name, command, options);
      if (parent || !queued) {
        const { readHostRegistry } =
          await import('./resources-hosts-config.js');
        assertNestedHostRequirements(await readHostRegistry(home), requires);
      }
    }
    const offload = optionValue(options, '--offload');
    // Disk headroom gate for heavy work; nested jobs were admitted already,
    // and --hosts dispatch applies its own local disk gate per placement.
    let diskCritical = false;
    let diskWaits = false;
    const diskGated = queued && !parent && !multiHost;
    if (diskGated) {
      const cwd = commandCwd(command);
      const disk = total.diskBands
        ? await bandedDiskAdmission(cwd, env, { bands: total.diskBands, home })
        : await diskAdmission({ cwd, env });
      if (disk.message)
        process.stderr.write(`[ttr resources] ${disk.message}\n`);
      diskCritical = disk.refuse;
      diskWaits = Boolean(disk.waits);
    }
    if (!shim && queued && offload && !parent) {
      const code = await offloadRun({
        home,
        lanes: resourceLanes(total),
        target: offload,
        argv: [name, ...command],
        timeout: optionValue(options, '--timeout'),
        saturated: diskCritical || diskWaits,
      });
      if (code !== undefined) {
        process.exitCode = code;
        return;
      }
    }
    if (diskCritical) {
      process.exitCode = 75;
      return;
    }
    if (enabled && !shim) {
      const bin = await installedResourceShims(home);
      env.PATH = `${bin}:${env.PATH || ''}`;
    }
    if (!shim && queued && !parent && multiHost) {
      if (offload) throw new Error('Use --hosts or --offload, not both.');
      const { hostsRun } = await import('./resources-hosts-dispatch.js');
      const { hostsDependencies, hostsJobClass } =
        await import('./resources-hosts-cli.js');
      const jobClass = hostsJobClass(optionValue(options, '--class'));
      const { hostsRequirements } =
        await import('./resources-hosts-requirements.js');
      const timeout = optionValue(options, '--timeout');
      process.exitCode = await hostsRun({
        home,
        command: name,
        args: command,
        jobClass,
        auto: automatic === 'auto',
        dryRun,
        requires: hostsRequirements(name, command, options),
        env,
        deps: hostsDependencies({
          home,
          name,
          real,
          command,
          env,
          timeoutSeconds: timeout ? parseDurationSeconds(timeout) : undefined,
          ignorePressure: options.includes('--ignore-pressure'),
          priority,
        }),
      });
      return;
    }
    // Explicit budget demand for this ticket (otherwise inferred from the
    // classified tool); exported so shims and CI can declare it too.
    for (const [flag, variable] of [
      ['--tokens', 'TTR_RESOURCES_TOKENS'],
      ['--memory-gib', 'TTR_RESOURCES_MEMORY_GIB'],
    ] as const) {
      const value = optionValue(options, flag);
      if (value === undefined) continue;
      const number = Number(value);
      if (!(number > 0) || (flag === '--tokens' && !Number.isInteger(number)))
        throw new Error(
          `${flag} must be a positive ${flag === '--tokens' ? 'integer' : 'number'}.`
        );
      env[variable] = String(number);
    }
    // Local turbo runs request a run summary so the cache reuse is reported.
    const summary = planTurboSummary(
      name,
      queued ? command : args,
      commandCwd(command)
    );
    const onSpawn = summary.root
      ? async () => snapshotTurboSummaries(summary)
      : undefined;
    // Keep the original request separate from the sanitized child environment.
    // A host policy change can make a previously lower floor more restrictive.
    const checkDisk: typeof diskGate = (path, current, probe, disk) => {
      const floor = disk?.bands.lowGiB ?? resourceDiskFloorGiB({});
      const stricter =
        requestedFloor !== undefined && Number(requestedFloor) >= floor;
      return diskGate(
        path,
        stricter
          ? { ...current, TTR_RESOURCES_MIN_FREE_GIB: requestedFloor }
          : current,
        probe,
        disk
      );
    };
    process.exitCode = queued
      ? await queuedResourceCommand(
          home,
          real,
          summary.args,
          env,
          !shim && options.includes('--ignore-pressure'),
          resourceLanes(total),
          undefined,
          undefined,
          checkDisk,
          onSpawn,
          priority
        )
      : await spawnResourceCommand(
          trivial ?? real,
          summary.args,
          env,
          false,
          onSpawn
        );
    await reportTurboSummary(summary);
    return;
  }
  if (action === 'offload')
    return resourcesOffloadStatus(
      home,
      optionValue(options, '--runner') ?? 'auto',
      options.includes('--json')
    );
  if (action === 'disk') return runDiskCommand(home, options);
  if (await runResourceAdmin(home, action, options)) return;
  throw new Error(
    `Unknown resources action: ${action}. Use ttr resources --help.`
  );
}

function optionValue(options: string[], name: string) {
  const index = options.indexOf(name);
  return index < 0 ? undefined : options[index + 1];
}

function priorityOptionValue(options: string[]) {
  let value: string | undefined;
  for (let i = 1; i < options.length; i++) {
    const option = options[i]!;
    if (option === '--priority') value = options[++i];
    else if (option.startsWith('--priority='))
      value = option.slice('--priority='.length);
  }
  return value;
}
