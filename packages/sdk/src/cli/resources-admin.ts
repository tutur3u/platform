import { availableParallelism, totalmem } from 'node:os';
import { basename, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { installedBuildIdentity } from './build-identity';
import {
  atomicJson,
  defaultResourceConfig,
  hostLaneCeiling,
  maxResourceLanes,
  readResourceConfig,
  resourceLanes,
  resourceMaxLanes,
  type ValidationLanes,
} from './resources-config';
import { resourceSnapshot } from './resources-diagnostics';
import { resourceDiskStatus } from './resources-disk-gate';
import { resolvePriorityAging } from './resources-priority';
import { resourceQueueStatus } from './resources-queue';
import { reclaimReport } from './resources-reclaim-report';
import { setupResources, uninstallResources } from './resources-setup';
import { reclaimResourceSlots, withAdmission } from './resources-slots';
import {
  renderResourceStatus,
  resourceStatusDetails,
} from './resources-status';
export async function runResourceAdmin(
  home: string,
  action: string,
  options: string[]
) {
  if (action === 'setup') {
    const roots: string[] = [];
    let shell = basename(process.env.SHELL || 'none');
    let workers: number | undefined;
    let turbo: number | undefined;
    let lanes: ValidationLanes | undefined;
    let maxLanes: number | undefined;
    for (let i = 1; i < options.length; i++) {
      const arg = options[i]!;
      if (/^--(?:root|shell|workers|turbo|lanes|max-lanes)$/u.test(arg)) {
        const value = options[++i];
        if (!value || value.startsWith('--'))
          throw new Error(`Missing value for ${arg}.`);
        if (arg === '--root') roots.push(value);
        if (arg === '--shell') shell = value;
        if (arg === '--workers') workers = Number(value);
        if (arg === '--turbo') turbo = Number(value);
        if (arg === '--max-lanes') maxLanes = Number(value);
        if (arg === '--lanes') {
          // The same bound setup enforces: maxResourceLanes, not a literal.
          if (!/^[1-9]\d*$/u.test(value) || Number(value) > maxResourceLanes)
            throw new Error(
              `--lanes must be an integer from 1 to ${maxResourceLanes}.`
            );
          lanes = Number(value);
        }
      } else if (
        !['--dry-run', '--force', '--json', '--no-update-check'].includes(arg)
      )
        throw new Error(`Unknown setup option: ${arg}`);
    }
    const plan = await setupResources({
      home,
      roots,
      shell,
      workers,
      turbo,
      lanes,
      maxLanes,
      dryRun: options.includes('--dry-run'),
      force: options.includes('--force'),
    });
    if (!plan) throw new Error('Resource setup was cancelled.');
    for (const replacement of plan.replacements) {
      process.stderr.write(
        `[ttr resources] ${options.includes('--dry-run') ? 'Would replace' : 'Replaced'} ${replacement.path}\nFrom: ${replacement.previous.trim()}\nTo: ${replacement.next.trim()}\n`
      );
    }
    process.stdout.write(
      options.includes('--json')
        ? `${JSON.stringify(plan, null, 2)}\n`
        : `${options.includes('--dry-run') ? 'Planned' : 'Installed'} resource control: ${resourceLanes(plan.config)} base lane(s), up to ${resourceMaxLanes(plan.config)} lane(s), ${plan.config.vitestWorkers} total Vitest workers, Turbo ${plan.config.turboConcurrency}.\nProjects: ${plan.config.roots.join(', ')}\nShell hooks: ${plan.shellFiles.join(', ') || 'none'}\nOpen a new shell; existing jobs keep their current settings.\n`
    );
    return true;
  }
  if (action === 'reclaim') {
    const apply = options.includes('--apply');
    const slots = await reclaimResourceSlots(home, apply);
    process.stdout.write(await reclaimReport(home, slots, apply));
    return true;
  }
  if (action === 'monitor') {
    const index = options.indexOf('--seconds');
    const seconds = index < 0 ? 60 : Number(options[index + 1]);
    if (!Number.isInteger(seconds) || seconds < 1 || seconds > 3600)
      throw new Error('--seconds must be an integer from 1 to 3600.');
    const deadline = Date.now() + seconds * 1000;
    do {
      process.stdout.write(`${JSON.stringify(await resourceSnapshot())}\n`);
      if (Date.now() + 5000 >= deadline) break;
      await sleep(5000);
    } while (Date.now() < deadline);
    return true;
  }
  if (action === 'hosts') {
    const { runHostsAction } = await import('./resources-hosts-cli.js');
    await runHostsAction(home, options);
    return true;
  }
  if (action === 'status') {
    // Status must explain an unusable config instead of failing with it.
    let config: Awaited<ReturnType<typeof readResourceConfig>>;
    let configError: string | undefined;
    try {
      config = await readResourceConfig(home);
    } catch (error) {
      configError = error instanceof Error ? error.message : String(error);
    }
    const limits = config || defaultResourceConfig();
    const now = Date.now();
    const priorityAging = resolvePriorityAging(limits);
    // An invalid config's lane count is unknown: read every possible slot so
    // running owners are still reported instead of closing status.
    const state = await resourceQueueStatus(
      home,
      resourceLanes(limits),
      configError
        ? { ...limits, maxValidationLanes: maxResourceLanes }
        : limits,
      now,
      priorityAging
    );
    const ceiling = hostLaneCeiling();
    const configWarnings = [
      ...(configError
        ? [
            `${configError} Explicit runs fail and shims run without admission until it is fixed.`,
          ]
        : []),
      ...(config && !config.enabled
        ? [
            'Resource admission is disabled: shims run tools without queueing. Run `ttr resources enable` to restore it.',
          ]
        : []),
      ...(resourceLanes(limits) > ceiling
        ? [
            `validationLanes ${resourceLanes(limits)} exceeds this host's lane ceiling ${ceiling}; at most ${state.effectiveLanes} lane(s) are admitted.`,
          ]
        : resourceMaxLanes(limits) > ceiling
          ? [
              `maxValidationLanes ${resourceMaxLanes(limits)} exceeds this host's lane ceiling ${ceiling}; burst admission stops at ${state.effectiveLanes} lane(s).`,
            ]
          : []),
    ];
    const details = await resourceStatusDetails(
      state,
      now,
      undefined,
      priorityAging
    );
    const result = {
      disk: await resourceDiskStatus(
        process.cwd(),
        process.env,
        config?.diskBands && { bands: config.diskBands, home }
      ),
      ...installedBuildIdentity(),
      installed: Boolean(config) || Boolean(configError),
      enabled: config?.enabled ?? false,
      config: configError
        ? { state: 'invalid', error: configError }
        : {
            state: !config
              ? 'missing'
              : config.enabled
                ? 'enabled'
                : 'disabled',
          },
      hostLaneCeiling: ceiling,
      home,
      machine: {
        platform: process.platform,
        memoryGiB: Math.round(totalmem() / 1024 ** 3),
        cpus: availableParallelism(),
      },
      limits,
      priorityAging,
      ...state,
      ...details,
      warnings: [...configWarnings, ...details.warnings],
    };
    process.stdout.write(
      options.includes('--json')
        ? `${JSON.stringify(result, null, 2)}\n`
        : renderResourceStatus(result)
    );
    // Still a failure for scripts: admission cannot work with this config.
    if (configError) {
      process.stderr.write(`[ttr resources] ${configError}\n`);
      process.exitCode = 1;
    }
    return true;
  }
  if (action === 'enable' || action === 'disable') {
    await withAdmission(home, async () => {
      const config = await readResourceConfig(home);
      if (!config) throw new Error('Run ttr resources setup first.');
      await atomicJson(join(home, 'config.json'), {
        ...config,
        enabled: action === 'enable',
      });
    });
    process.stdout.write(
      `Resource admission ${action}d for future commands.\n`
    );
    return true;
  }
  if (action === 'uninstall') {
    await uninstallResources(home);
    process.stdout.write(
      'Resource hooks removed. Configuration and original shell backups preserved.\n'
    );
    return true;
  }
  return false;
}
