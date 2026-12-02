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
  cleanServerText,
  projectAction,
  projectMonitor,
  projectMutation,
  projectSession,
  projectWindow,
} from './output';
import {
  collectStatus,
  detectAnomalies,
  MAX_WATCH_SECONDS,
  MIN_WATCH_SECONDS,
  pollingFailures,
  renderStatus,
  sessionEnded,
  type StatusSnapshot,
} from './status';
import {
  clearSession,
  edufestHome,
  loadSession,
  markRevokePending,
  type ResolvedTarget,
  resolveTarget,
  saveSession,
  type StoredSession,
} from './targets';
import {
  readWindowIntent,
  recordWindowIntent,
  windowIntentFile,
} from './window-intents';

export interface EdufestDeps {
  /** Interactive confirmation for destructive changes; undefined means no terminal. */
  confirm?: (prompt: string) => Promise<string | undefined>;
  env?: NodeJS.ProcessEnv;
  fetch?: typeof globalThis.fetch;
  now?: () => number;
  open?: (url: string) => void;
  random?: () => number;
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
  const writeError = deps.stderr ?? ((text) => process.stderr.write(text));
  const stderr = (text: string) =>
    writeError(text.split('\n').map(cleanServerText).join('\n'));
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

    const target = resolveTarget(flags, env);
    if (group === 'login') {
      const snapshot = await loadSession(home, target.baseUrl);
      if (snapshot?.revokePending)
        throw new GuardError(
          'A revocation is pending. Run ttr edufest logout --retry before signing in.'
        );
      const session = await loginWithBrowser({
        baseUrl: target.baseUrl,
        fetch: deps.fetch,
        open: deps.open ?? openBrowser,
        print: (line) => stderr(`${line}\n`),
      });
      await saveSession(home, session, snapshot ?? null);
      emit(
        json
          ? {
              target: target.name,
              user: session.user && {
                id: cleanServerText(session.user.id),
                email:
                  typeof session.user?.email === 'string'
                    ? cleanServerText(session.user.email)
                    : undefined,
              },
              expiresAt: session.expiresAt,
            }
          : `Signed in to EduFest ${target.name} as ${cleanServerText(session.user?.email ?? session.user?.id ?? 'organiser')}.`
      );
      return 0;
    }
    if (group === 'logout') {
      emit(await signOut(home, target, flags, deps.fetch));
      return 0;
    }

    const { client, session } = await signedInClient(
      home,
      target,
      deps.fetch,
      now()
    );
    if (group === 'whoami') {
      emit(projectSession(await client.whoami()));
      return 0;
    }
    if (group === 'status')
      return await runStatus(client, target, flags, emit, deps, now);

    const def = findCommand(group, action);
    if (!def)
      throw new UsageError(
        `Unknown command: ttr edufest ${[group, action].filter(Boolean).join(' ')}. See ttr edufest help.`
      );
    if (def.write && flags['dry-run'] !== true) {
      await requireWriteCapability(client, def);
    } else if (
      def.availability !== 'live' &&
      def.call.kind === 'action' &&
      !(await relays(client, def.call.name, def.availability))
    ) {
      stderr(
        `ttr edufest ${def.group} ${def.action} needs ${def.call.name}, which ${target.name} does not serve yet${def.owner ? ` (owner ${def.owner})` : ''}.\n`
      );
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
        recheckWrite: async () => {
          const checkSession = async () => {
            const current = await activeSession(home, target, now());
            if (
              current.revision !== session.revision ||
              current.token !== session.token
            )
              throw new GuardError(
                'The EduFest session changed during confirmation. Run the command again.'
              );
          };
          await checkSession();
          await requireWriteCapability(client, def);
          await checkSession();
        },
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

async function relayActions(client: EdufestClient) {
  const who = await client.whoami<{ actions?: unknown }>();
  const actions = who?.actions;
  if (
    Array.isArray(actions) &&
    actions.every(
      (action): action is string =>
        typeof action === 'string' && /^[a-z][a-z0-9_.-]*$/u.test(action)
    )
  )
    return actions;
}

async function requireWriteCapability(client: EdufestClient, def: CommandDef) {
  const actions = await relayActions(client);
  const name =
    def.call.kind === 'action' ? def.call.name : 'voting-window.write';
  if (!actions?.includes(name))
    throw new EdufestApiError('read_only', READ_ONLY_MESSAGE, 403);
}

async function activeSession(
  home: string,
  target: ResolvedTarget,
  now: number
): Promise<StoredSession> {
  const session = await loadSession(home, target.baseUrl);
  if (!session)
    throw new EdufestApiError(
      'unauthenticated',
      `Not signed in to EduFest ${target.name}. Run ttr edufest login --target ${target.name}.`,
      401
    );
  if (session.revokePending)
    throw new GuardError(
      'A revocation is pending. Run ttr edufest logout --retry.'
    );
  if (session.expiresAt <= now)
    throw new EdufestApiError(
      'unauthenticated',
      `EduFest ${target.name} session expired. Run ttr edufest login --target ${target.name}.`,
      401
    );
  return session;
}

async function signedInClient(
  home: string,
  target: ResolvedTarget,
  fetch: typeof globalThis.fetch | undefined,
  now: number
) {
  const session = await activeSession(home, target, now);
  return {
    session,
    client: new EdufestClient({
      baseUrl: target.baseUrl,
      fetch,
      token: session.token,
    }),
  };
}

async function signOut(
  home: string,
  target: ResolvedTarget,
  flags: Record<string, string | boolean>,
  fetch: typeof globalThis.fetch | undefined
) {
  const force = flags['force-local'] === true;
  const retry = flags.retry === true;
  if (force && retry)
    throw new UsageError('Use either --retry or --force-local.');
  const session = await loadSession(home, target.baseUrl);
  if (!session) return `No local EduFest ${target.name} session.`;
  if (force) {
    await clearSession(home, session);
    return `Removed the local EduFest ${target.name} session. Server revocation was not confirmed.`;
  }
  if (session.revokePending && !retry)
    throw new Error(
      'EduFest revocation is pending. Run logout --retry or --force-local.'
    );
  if (retry && !session.revokePending)
    throw new UsageError(
      'No EduFest revocation is pending. Run logout to sign out.'
    );
  const client = new EdufestClient({
    baseUrl: target.baseUrl,
    fetch,
    token: session.token,
  });
  const pending = await markRevokePending(home, session);
  try {
    await client.revoke();
  } catch {
    throw new Error(
      `EduFest admin did not confirm revocation. Run ttr edufest logout --retry --target ${target.name}, or use --force-local to discard the local token.`
    );
  }
  await clearSession(home, pending);
  return `Signed out of EduFest ${target.name}.`;
}

interface RunContext {
  argv: string[];
  confirm: (prompt: string) => Promise<string | undefined>;
  client: EdufestClient;
  emit: (value: unknown) => void;
  home: string;
  now: () => number;
  recheckWrite: () => Promise<void>;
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
    return client.votingWindow(params);
  }
  return client.action(def.call.name, params, requestId, reason);
}

async function runCatalogCommand(
  def: CommandDef,
  input: { args: string[]; flags: Record<string, string | boolean> },
  ctx: RunContext
) {
  let params =
    def.call.kind === 'window' && def.write ? {} : (def.build?.(input) ?? {});
  if (!def.write) {
    const result = await call(def, ctx.client, params);
    const projected =
      def.call.kind === 'action'
        ? projectAction(def.call.name, result)
        : def.call.kind === 'window'
          ? projectWindow(result)
          : projectMonitor(result);
    ctx.emit(def.view ? def.view(projected, input) : projected);
    return 0;
  }
  const closesHall =
    def.call.kind === 'action' &&
    def.call.name === 'settings.update' &&
    params.open === false;
  const destructive = def.write.destructive || closesHall;
  const plan = planMutation({ destructive }, input.flags, ctx.target.name);
  if (def.reasonInParams) params = { ...params, reason: plan.reason };
  let windowRequest:
    | {
        file: ReturnType<typeof windowIntentFile>;
        fingerprint: string;
        body: string;
      }
    | undefined;
  if (def.call.kind === 'window') {
    const file = windowIntentFile(ctx.home, ctx.target.baseUrl, plan.requestId);
    const fingerprint = JSON.stringify({
      action: def.action,
      args: input.args,
      revision: input.flags.revision,
      until: input.flags.until,
      reason: plan.reason,
    });
    const previousBody = plan.dryRun
      ? undefined
      : await readWindowIntent(file, fingerprint);
    if (previousBody !== undefined) {
      const { requestId: _requestId, ...original } = JSON.parse(
        previousBody
      ) as Record<string, unknown>;
      params = original;
    } else {
      const suppliedRevision = input.flags.revision;
      const revision =
        typeof suppliedRevision === 'string' && suppliedRevision.trim() !== ''
          ? Number(suppliedRevision)
          : suppliedRevision === undefined
            ? await windowRevision(ctx.client)
            : NaN;
      if (!Number.isSafeInteger(revision) || revision < 0)
        throw new UsageError('--revision must be a non-negative integer.');
      params = { ...def.build?.(input), revision };
    }
    windowRequest = {
      file,
      fingerprint,
      body:
        previousBody ??
        JSON.stringify({ ...params, requestId: plan.requestId }),
    };
  }
  const label =
    def.call.kind === 'action'
      ? def.call.name
      : `voting-window.${String(params.op)}`;
  const screenRotation = label === 'screens.rotate';
  const entry = {
    action: label,
    at: new Date(ctx.now()).toISOString(),
    dryRun: plan.dryRun,
    params: screenRotation ? {} : params,
    reason: plan.reason,
    requestId: plan.requestId,
    target: ctx.target.name,
  };
  if (plan.needsConfirmation) {
    const confirmation = closesHall ? 'close' : def.action;
    const answer = await ctx.confirm(
      `${label} on ${ctx.target.name} ${JSON.stringify(entry.params)} is destructive. Type "${confirmation}" to continue: `
    );
    if (answer === undefined)
      throw new GuardError(
        'This change is destructive. Review it with --dry-run, then pass --yes (no terminal to confirm in).'
      );
    if (answer.trim() !== confirmation)
      throw new GuardError('Not confirmed; nothing was sent.');
  }
  if (plan.dryRun) {
    await appendJournal(ctx.home, { ...entry, outcome: 'dry-run' });
    ctx.emit({
      dryRun: true,
      target: ctx.target.name,
      action: label,
      destructive,
      ...(screenRotation ? {} : { params }),
      reason: plan.reason,
      requestId: plan.requestId,
    });
    return 0;
  }
  try {
    const body =
      windowRequest &&
      (await recordWindowIntent(
        windowRequest.file,
        windowRequest.fingerprint,
        windowRequest.body
      ));
    if (plan.needsConfirmation) await ctx.recheckWrite();
    const result =
      body !== undefined
        ? await ctx.client.sendVotingWindowIntent(body)
        : await call(def, ctx.client, params, plan.requestId, plan.reason);
    await appendJournal(ctx.home, { ...entry, outcome: 'applied' });
    ctx.emit({
      applied: true,
      action: label,
      requestId: plan.requestId,
      result: projectMutation(label, result),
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
      ctx.stderr(
        screenRotation
          ? `Retry with --request-id ${plan.requestId}.\n`
          : `${retryHint(ctx.argv, plan.requestId)}\n`
      );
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
  const actions = await relayActions(client);
  if (actions) return actions.includes(name);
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
  if (
    !Number.isInteger(requested) ||
    requested < 1 ||
    requested > MAX_WATCH_SECONDS
  )
    throw new UsageError(
      `--interval must be between 1 and ${MAX_WATCH_SECONDS} seconds.`
    );
  const seconds = Math.max(MIN_WATCH_SECONDS, requested);
  const sleep =
    deps.sleep ??
    ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const keep = deps.keepWatching ?? (() => true);
  let previous: StatusSnapshot | undefined;
  let failures = 0;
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
        : renderStatus(snapshot, previous)
    );
    previous = snapshot;
    const { failed, retryAfterSeconds } = pollingFailures(snapshot);
    failures = failed ? failures + 1 : 0;
    const delay = failures
      ? Math.min(
          MAX_WATCH_SECONDS,
          Math.max(
            seconds,
            seconds *
              2 ** Math.min(failures, 6) *
              (0.5 + (deps.random ?? Math.random)())
          )
        )
      : seconds;
    if (retryAfterSeconds > MAX_WATCH_SECONDS)
      throw new Error(
        'EduFest admin requested a retry in more than ten minutes. The watch has stopped.'
      );
    await sleep(Math.ceil(Math.max(delay, retryAfterSeconds) * 1000));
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
  if (action === 'end') {
    const id = typeof flags.id === 'string' ? flags.id : undefined;
    emit({ incident: await endIncident(home, text, at, id) });
    return 0;
  }
  const write = { start: startIncident, note: noteIncident }[action ?? ''];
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
      const target = resolveTarget(flags, env);
      const { client } = await signedInClient(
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
