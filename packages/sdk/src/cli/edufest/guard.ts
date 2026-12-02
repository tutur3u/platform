import { randomUUID } from 'node:crypto';
import { appendFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { EdufestTarget } from './targets';

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/u;
const MIN_REASON = 8;
const MAX_REASON = 200;

export interface MutationSpec {
  /** Destructive operations remove players, votes or access; they need --yes. */
  destructive: boolean;
}

export interface MutationFlags {
  'confirm-production'?: boolean | string;
  'dry-run'?: boolean | string;
  reason?: boolean | string;
  'request-id'?: boolean | string;
  yes?: boolean | string;
}

export interface MutationPlan {
  dryRun: boolean;
  /** Destructive and not pre-confirmed with --yes: ask interactively or refuse. */
  needsConfirmation: boolean;
  reason: string;
  requestId: string;
}

export class GuardError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GuardError';
  }
}

/** Keep control characters out of reasons; they end up in audit rows and terminals. */
export function cleanReason(value: unknown) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

export function planMutation(
  spec: MutationSpec,
  flags: MutationFlags,
  target: EdufestTarget
): MutationPlan {
  const dryRun = flags['dry-run'] === true || flags['dry-run'] === 'true';
  const reason = cleanReason(flags.reason);
  if (reason.length < MIN_REASON)
    throw new GuardError(
      `Every change needs --reason "<why>" (at least ${MIN_REASON} characters); it is written to the audit log.`
    );
  if (reason.length > MAX_REASON)
    throw new GuardError(`--reason is limited to ${MAX_REASON} characters.`);
  const supplied = flags['request-id'];
  if (
    supplied !== undefined &&
    (typeof supplied !== 'string' || !UUID.test(supplied))
  )
    throw new GuardError('--request-id must be a lowercase UUID.');
  const requestId = typeof supplied === 'string' ? supplied : randomUUID();
  if (!dryRun) {
    if (target === 'production' && flags['confirm-production'] !== true)
      throw new GuardError(
        'Production changes also need --confirm-production.'
      );
  }
  const needsConfirmation = !dryRun && spec.destructive && flags.yes !== true;
  return { dryRun, needsConfirmation, reason, requestId };
}

export interface JournalEntry {
  action: string;
  at: string;
  actor?: string;
  dryRun: boolean;
  outcome: 'applied' | 'dry-run' | 'failed';
  error?: string;
  params: Record<string, unknown>;
  reason: string;
  requestId: string;
  target: EdufestTarget;
}

/**
 * The operator's own append-only record of every change attempt. The Hall's
 * control audit is authoritative; this journal adds the reason, the dry runs and
 * the failures, and is what `ttr edufest incident export` folds into a timeline.
 */
export async function appendJournal(home: string, entry: JournalEntry) {
  await mkdir(home, { recursive: true, mode: 0o700 });
  await appendFile(join(home, 'journal.jsonl'), `${JSON.stringify(entry)}\n`, {
    mode: 0o600,
  });
}

/** Printed after a failed send so the operator retries with the same id. */
export function retryHint(argv: string[], requestId: string) {
  const kept = argv.filter((arg, index) => {
    if (arg.startsWith('--request-id')) return false;
    return argv[index - 1] !== '--request-id';
  });
  const command = kept
    .map((arg) =>
      /^[\w./:=+,-]+$/u.test(arg) ? arg : `'${arg.replaceAll("'", "'\\''")}'`
    )
    .join(' ');
  return `Retry safely with the same id: ttr edufest ${command} --request-id ${requestId}`;
}
