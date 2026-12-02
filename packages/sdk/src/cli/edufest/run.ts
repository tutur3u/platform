import { openBrowser } from '../browser';
import type { CommandDef } from './catalog-core';
import { UsageError } from './catalog-core';
import { findCommand, listCommands } from './catalog';
import { EdufestApiError, EdufestClient, READ_ONLY_MESSAGE } from './client';
import { parseEdufestArgs } from './args';
import { appendJournal, GuardError, planMutation, retryHint } from './guard';
import { edufestHelp } from './help';
import {
  currentIncident,
  endIncident,
  incidentTimeline,
  noteIncident,
  renderTimeline,
  startIncident,
} from './incident';
import { loginWithBrowser } from './login';
import {
  collectStatus,
  detectAnomalies,
  MIN_WATCH_SECONDS,
  renderStatus,
  sessionEnded,
  type StatusSnapshot,
} from './status';
import {
  clearSession,
  edufestHome,
  loadSession,
  type ResolvedTarget,
  resolveTarget,
  saveSession,
} from './targets';

export interface EdufestDeps {
  /** Interactive confirmation for destructive changes; undefined means no terminal. */
  confirm?: (prompt: string) => Promise<string | undefined>;
  env?: NodeJS.ProcessEnv;
  fetch?: typeof globalThis.fetch;
  now?: () => number;
  open?: (url: string) => void;
  sleep?: (ms: number) => Promise<void>;
  stderr?: (text: string) => void;
  stdout?: (text: string) => void;
  /** Stops `status --watch`; tests pass a bounded predicate. */
  keepWatching?: (round: number) => boolean;
}

/** Exit codes: 0 ok, 1 failure, 2 usage or guard refusal, 3 server side not available, 4 anomalies. */
export async function runEdufestCommand(
  argv: string[],
  deps: EdufestDeps = {}
) {
  const stdout = deps.stdout ?? ((text) => process.stdout.write(text));
  const stderr = deps.stderr ?? ((text) => process.stderr.write(text));
  const env = deps.env ?? process.env;
  const now = deps.now ?? Date.now;
  let parsed: ReturnType<typeof parseEdufestArgs>;
  try {
    parsed = parseEdufestArgs(argv);
  } catch (error) {
    stderr(`${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }
  const { flags, positionals } = parsed;
  const [group, action, ...args] = positionals;
  const json = flags.json === true;
  const emit = (value: unknown) =>
    stdout(
      `${typeof value === 'string' && !json ? value : JSON.stringify(value, null, 2)}\n`
    );

  if (!group || group === 'help' || flags.help === true) {
    stdout(edufestHelp(group === 'help' ? action : group));
    return 0;
  }

  try {
    const home = edufestHome(env);
    if (group === 'incident')
      return await runIncident(home, action, args, flags, emit, deps, env);
    if (group === 'commands') {
      emit(json ? listCommands() : edufestHelp('commands'));
      return 0;
    }

    const target = resolveTarget(flags as never, env);
    if (group === 'login') {
      const session = await loginWithBrowser({
        baseUrl: target.baseUrl,
        fetch: deps.fetch,
        open: deps.open ?? openBrowser,
        print: (line) => stderr(`${line}\n`),
      });
      await saveSession(home, session);
      emit(
        json
          ? {
              target: target.name,
              user: session.user,
              expiresAt: session.expiresAt,
            }
          : `Signed in to EduFest ${target.name} as ${session.user?.email ?? session.user?.id ?? 'organiser'}.`
      );
      return 0;
    }
    if (group === 'logout') {
      const session = await loadSession(home, target.baseUrl);
      if (session) {
        await new EdufestClient({
          baseUrl: target.baseUrl,
          fetch: deps.fetch,
          token: session.token,
        })
          .revoke()
          .catch(() => undefined);
      }
      await clearSession(home, target.baseUrl);
      emit(`Signed out of EduFest ${target.name}.`);
      return 0;
    }

    const client = await signedInClient(home, target, deps.fetch, now());
    if (group === 'whoami') {
      emit(await client.whoami());
      return 0;
    }
    if (group === 'status')
      return await runStatus(client, target, flags, emit, deps, now);

    const def = findCommand(group, action);
    if (!def)
      throw new UsageError(
        `Unknown command: ttr edufest ${[group, action].filter(Boolean).join(' ')}. See ttr edufest help.`
      );
    if (
      def.availability !== 'live' &&
      def.call.kind === 'action' &&
      !(await relays(client, def.call.name, def.availability))
    ) {
      stderr(
        `ttr edufest ${def.group} ${def.action} needs ${def.call.name}, which ${target.name} does not serve yet${def.owner ? ` (owner ${def.owner})` : ''}.\n`
      );
      return 3;
    }
    // A read-only deployment lists only read actions, so changes stop here before anything is planned or sent.
    if (
      def.write &&
      def.call.kind === 'action' &&
      flags['dry-run'] !== true &&
      !(await advertises(client, def.call.name))
    ) {
      stderr(`${READ_ONLY_MESSAGE}\n`);
      return 3;
    }
    return await runCatalogCommand(
      def,
      { args, flags },
      {
        argv,
        client,
        confirm: deps.confirm ?? ttyConfirm,
        emit,
        home,
        now,
        stderr,
        target,
      }
    );
  } catch (error) {
    stderr(`${error instanceof Error ? error.message : String(error)}\n`);
    if (error instanceof UsageError || error instanceof GuardError) return 2;
    if (error instanceof EdufestApiError && error.code === 'read_only')
      return 3;
    return 1;
  }
}

/** False only when whoami lists the relayed actions and this one is not among them. */
async function advertises(client: EdufestClient, name: string) {
  const who = await client.whoami<{ actions?: unknown }>();
  return !Array.isArray(who?.actions) || who.actions.includes(name);
}

async function signedInClient(
  home: string,
  target: ResolvedTarget,
  fetch: typeof globalThis.fetch | undefined,
  now: number
) {
  const session = await loadSession(home, target.baseUrl);
  if (!session)
    throw new EdufestApiError(
      'unauthenticated',
      `Not signed in to EduFest ${target.name}. Run ttr edufest login --target ${target.name}.`,
      401
    );
  if (session.expiresAt <= now)
    throw new EdufestApiError(
      'unauthenticated',
      `EduFest ${target.name} session expired. Run ttr edufest login --target ${target.name}.`,
      401
    );
  return new EdufestClient({
    baseUrl: target.baseUrl,
    fetch,
    token: session.token,
  });
}

interface RunContext {
  argv: string[];
  confirm: (prompt: string) => Promise<string | undefined>;
  client: EdufestClient;
  emit: (value: unknown) => void;
  home: string;
  now: () => number;
  stderr: (text: string) => void;
  target: ResolvedTarget;
}

async function call(
  def: CommandDef,
  client: EdufestClient,
  params: Record<string, unknown>,
  requestId?: string,
  reason?: string
) {
  if (def.call.kind === 'monitor') return client.voteMonitor();
  if (def.call.kind === 'window') {
    if (!requestId) return client.votingWindow(params);
    return client.votingWindow({ ...params, requestId });
  }
  return client.action(def.call.name, params, requestId, reason);
}

async function runCatalogCommand(
  def: CommandDef,
  input: { args: string[]; flags: Record<string, string | boolean> },
  ctx: RunContext
) {
  let params = def.build?.(input) ?? {};
  if (!def.write) {
    const result = await call(def, ctx.client, params);
    ctx.emit(def.view ? def.view(result, input) : result);
    return 0;
  }
  const plan = planMutation(def.write, input.flags, ctx.target.name);
  if (def.reasonInParams) params = { ...params, reason: plan.reason };
  if (def.call.kind === 'window') {
    const revision = input.flags.revision;
    params = {
      ...params,
      revision:
        typeof revision === 'string'
          ? Number(revision)
          : await windowRevision(ctx.client),
    };
  }
  const label =
    def.call.kind === 'action'
      ? def.call.name
      : `voting-window.${String(params.op)}`;
  const entry = {
    action: label,
    at: new Date(ctx.now()).toISOString(),
    dryRun: plan.dryRun,
    params,
    reason: plan.reason,
    requestId: plan.requestId,
    target: ctx.target.name,
  };
  if (plan.needsConfirmation) {
    const answer = await ctx.confirm(
      `${label} on ${ctx.target.name} ${JSON.stringify(params)} is destructive. Type "${def.action}" to continue: `
    );
    if (answer === undefined)
      throw new GuardError(
        'This change is destructive. Review it with --dry-run, then pass --yes (no terminal to confirm in).'
      );
    if (answer.trim() !== def.action)
      throw new GuardError('Not confirmed; nothing was sent.');
  }
  if (plan.dryRun) {
    await appendJournal(ctx.home, { ...entry, outcome: 'dry-run' });
    ctx.emit({
      dryRun: true,
      target: ctx.target.name,
      action: label,
      destructive: def.write.destructive,
      params,
      reason: plan.reason,
      requestId: plan.requestId,
    });
    return 0;
  }
  try {
    const result = await call(
      def,
      ctx.client,
      params,
      plan.requestId,
      plan.reason
    );
    await appendJournal(ctx.home, { ...entry, outcome: 'applied' });
    ctx.emit({
      applied: true,
      action: label,
      requestId: plan.requestId,
      result,
    });
    return 0;
  } catch (error) {
    await appendJournal(ctx.home, {
      ...entry,
      outcome: 'failed',
      error: error instanceof Error ? error.message : String(error),
    });
    if (
      error instanceof EdufestApiError &&
      (error.code === 'network' ||
        error.code === 'server' ||
        error.code === 'rate_limited')
    )
      ctx.stderr(`${retryHint(ctx.argv, plan.requestId)}\n`);
    throw error;
  }
}

/**
 * Newer actions light up as soon as the deployment relays them: whoami lists
 * the relayed actions. Without that list, relay-pending actions are tried and
 * server-pending ones are refused.
 */
async function relays(
  client: EdufestClient,
  name: string,
  availability: 'allowlist' | 'pending'
) {
  const who = await client.whoami<{ actions?: unknown }>();
  if (Array.isArray(who?.actions)) return who.actions.includes(name);
  return availability === 'allowlist';
}

async function ttyConfirm(prompt: string) {
  if (!process.stdin.isTTY || !process.stderr.isTTY) return undefined;
  const { createInterface } = await import('node:readline/promises');
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    return await rl.question(prompt);
  } finally {
    rl.close();
  }
}

async function windowRevision(client: EdufestClient) {
  const status = await client.votingWindow<{ revision?: unknown }>({
    op: 'status',
  });
  if (typeof status?.revision !== 'number')
    throw new Error('Voting window status did not include a revision.');
  return status.revision;
}

async function runStatus(
  client: EdufestClient,
  target: ResolvedTarget,
  flags: Record<string, string | boolean>,
  emit: (value: unknown) => void,
  deps: EdufestDeps,
  now: () => number
) {
  const json = flags.json === true;
  if (flags.watch !== true) {
    const snapshot = await collectStatus(client, target.name, now());
    const anomalies = detectAnomalies(snapshot);
    emit(json ? { ...snapshot, anomalies } : renderStatus(snapshot));
    return anomalies.some((a) => a.level === 'critical') ? 4 : 0;
  }
  const requested = Number(flags.interval ?? MIN_WATCH_SECONDS);
  const seconds = Number.isFinite(requested)
    ? Math.max(MIN_WATCH_SECONDS, requested)
    : MIN_WATCH_SECONDS;
  const sleep =
    deps.sleep ??
    ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const keep = deps.keepWatching ?? (() => true);
  let previous: StatusSnapshot | undefined;
  for (let round = 0; keep(round); round++) {
    const snapshot = await collectStatus(client, target.name, now());
    // CLI tokens last at most 15 minutes and are never renewed silently.
    if (sessionEnded(snapshot))
      throw new Error(
        `EduFest session ended (expired, revoked or admin role removed). Run ttr edufest login --target ${target.name}, then restart the watch.`
      );
    emit(
      json
        ? { ...snapshot, anomalies: detectAnomalies(snapshot, previous) }
        : `\u001b[2J\u001b[H${renderStatus(snapshot, previous)}`
    );
    previous = snapshot;
    await sleep(seconds * 1000);
  }
  return 0;
}

async function runIncident(
  home: string,
  action: string | undefined,
  args: string[],
  flags: Record<string, string | boolean>,
  emit: (value: unknown) => void,
  deps: EdufestDeps,
  env: NodeJS.ProcessEnv
) {
  const text = args.join(' ');
  const at = new Date((deps.now ?? Date.now)());
  const write = { start: startIncident, note: noteIncident, end: endIncident }[
    action ?? ''
  ];
  if (write && action !== 'export') {
    emit({ incident: await write(home, text, at) });
    return 0;
  }
  if (action === 'export' || action === 'show') {
    const id =
      (typeof flags.id === 'string' ? flags.id : undefined) ??
      (await currentIncident(home));
    if (!id) throw new UsageError('Pass --id <incident> or start one.');
    let audit: unknown[] = [];
    if (flags.audit === true) {
      const target = resolveTarget(flags as never, env);
      const client = await signedInClient(
        home,
        target,
        deps.fetch,
        at.getTime()
      );
      const rows = await client.action<{ rows?: unknown[] } | unknown[]>(
        'audit.list'
      );
      audit = Array.isArray(rows) ? rows : (rows?.rows ?? []);
    }
    const rows = await incidentTimeline(home, id, audit);
    emit(
      flags.json === true ? { incident: id, rows } : renderTimeline(id, rows)
    );
    return 0;
  }
  throw new UsageError('Use ttr edufest incident start|note|end|export.');
}
