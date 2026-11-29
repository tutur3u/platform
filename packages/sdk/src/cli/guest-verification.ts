import type { TuturuuuUserClient } from '../platform';
import { getInfrastructureOrigin } from '../platform-devbox-fleet';
import {
  GUEST_VERIFICATION_PRODUCTS,
  GuestVerificationAdminClient,
  type GuestVerificationApiResult,
  type GuestVerificationProduct,
  type GuestVerificationScope,
} from '../platform-guest-verification';
import { type FlagValue, getFlag } from './args';

export const GUEST_VERIFICATION_EXIT = {
  forbidden: 3,
  ok: 0,
  unavailable: 5,
  usage: 1,
} as const;

const MIN_TTL_SECONDS = 5 * 60;
const DEFAULT_TTL_SECONDS = 2 * 60 * 60;
const MAX_TTL_SECONDS = 24 * 60 * 60;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

type Options = {
  api?: GuestVerificationAdminClient;
  client: TuturuuuUserClient;
  flags: Record<string, FlagValue>;
  json: boolean;
  out?: (text: string) => void;
  positionals: string[];
};

class UsageError extends Error {}

export function parseGuestVerificationDuration(value: string): number {
  const match = value.trim().match(/^(\d{1,4})([mh])$/u);
  if (!match) {
    throw new UsageError(
      'Invalid --for duration. Use minutes or hours such as 30m, 2h, or 24h.'
    );
  }
  const seconds = Number(match[1]) * (match[2] === 'h' ? 3600 : 60);
  if (
    !Number.isSafeInteger(seconds) ||
    seconds < MIN_TTL_SECONDS ||
    seconds > MAX_TTL_SECONDS
  ) {
    throw new UsageError('--for duration must be between 5m and 24h.');
  }
  return seconds;
}

function resolveApi(options: Options) {
  if (options.api) return options.api;
  const base = options.client.getClientOptions().baseUrl;
  options.api = new GuestVerificationAdminClient(
    options.client.getClientOptions(getInfrastructureOrigin(base ?? ''))
  );
  return options.api;
}

function parseProduct(
  raw: string | undefined,
  required: boolean
): GuestVerificationProduct | undefined {
  if (!raw) {
    if (required) {
      throw new UsageError(
        `Pass --product <${GUEST_VERIFICATION_PRODUCTS.join('|')}>.`
      );
    }
    return undefined;
  }
  if (
    !(GUEST_VERIFICATION_PRODUCTS as readonly string[]).includes(
      raw.toLowerCase()
    )
  ) {
    throw new UsageError(
      `Unsupported --product "${raw}". Supported: ${GUEST_VERIFICATION_PRODUCTS.join(', ')}.`
    );
  }
  return raw.toLowerCase() as GuestVerificationProduct;
}

function parseScope(flags: Record<string, FlagValue>): {
  scope: GuestVerificationScope;
  scopeId: string | null;
} {
  const ws = getFlag(flags, 'ws');
  const room = getFlag(flags, 'room');
  if (ws && room) {
    throw new UsageError('Pass at most one of --ws <uuid> or --room <uuid>.');
  }
  if (ws) {
    if (!UUID.test(ws)) throw new UsageError('Invalid --ws UUID.');
    return { scope: 'workspace', scopeId: ws.toLowerCase() };
  }
  if (room) {
    if (!UUID.test(room)) throw new UsageError('Invalid --room UUID.');
    return { scope: 'room', scopeId: room.toLowerCase() };
  }
  return { scope: 'product', scopeId: null };
}

function parseReason(flags: Record<string, FlagValue>): string {
  const reason = getFlag(flags, 'reason')?.trim() ?? '';
  if (reason.length < 3 || reason.length > 500) {
    throw new UsageError('Pass --reason "<3..500 chars>".');
  }
  return reason;
}

function emit(options: Options, data: unknown, text: string) {
  const write = options.out ?? ((line: string) => process.stdout.write(line));
  write(options.json ? `${JSON.stringify(data, null, 2)}\n` : `${text}\n`);
}

function fail(
  options: Options,
  result: Extract<GuestVerificationApiResult<unknown>, { ok: false }>
) {
  const exitCode =
    result.status === 401 || result.status === 403
      ? GUEST_VERIFICATION_EXIT.forbidden
      : result.status >= 500
        ? GUEST_VERIFICATION_EXIT.unavailable
        : GUEST_VERIFICATION_EXIT.usage;
  process.exitCode = exitCode;
  emit(
    options,
    { error: result.error, status: result.status },
    `Error (${result.status}): ${result.error}`
  );
}

export async function runGuestVerificationCommand(options: Options) {
  const action = options.positionals[1];
  try {
    if (action === 'status') {
      const product = parseProduct(getFlag(options.flags, 'product'), false);
      const rawLimit = getFlag(options.flags, 'audit-limit');
      const auditLimit = rawLimit ? Number.parseInt(rawLimit, 10) : undefined;
      if (
        rawLimit !== undefined &&
        (!Number.isInteger(auditLimit) ||
          (auditLimit ?? 0) < 1 ||
          (auditLimit ?? 0) > 200)
      ) {
        throw new UsageError('--audit-limit must be an integer from 1 to 200.');
      }
      const result = await resolveApi(options).status({
        ...(product ? { product } : {}),
        includeExpired: options.flags['include-expired'] === true,
        ...(auditLimit ? { auditLimit } : {}),
      });
      if (!result.ok) return fail(options, result);
      const active = result.data.overrides.filter((row) => row.active);
      const lines = active.length
        ? [
            `Active guest verification overrides (${active.length}):`,
            ...active.map(
              (row) =>
                `  [${row.product}/${row.scope}${row.scopeId ? `:${row.scopeId}` : ''}] expires ${row.expiresAt} — ${row.reason} (by ${row.createdByEmail ?? row.createdBy})`
            ),
          ]
        : ['Guest verification is ON (default). No active overrides.'];
      return emit(options, result.data, lines.join('\n'));
    }

    if (action === 'disable') {
      const product = parseProduct(getFlag(options.flags, 'product'), true)!;
      const { scope, scopeId } = parseScope(options.flags);
      const rawFor = getFlag(options.flags, 'for');
      const ttlSeconds = rawFor
        ? parseGuestVerificationDuration(rawFor)
        : DEFAULT_TTL_SECONDS;
      const reason = parseReason(options.flags);
      const result = await resolveApi(options).disable({
        product,
        scope,
        scopeId,
        ttlSeconds,
        reason,
      });
      if (!result.ok) return fail(options, result);
      const { override } = result.data;
      return emit(
        options,
        result.data,
        `Disabled guest verification for ${override.product} (${override.scope}${override.scopeId ? ` ${override.scopeId}` : ''}) until ${override.expiresAt}.`
      );
    }

    if (action === 'enable') {
      const product = parseProduct(getFlag(options.flags, 'product'), true)!;
      const { scope, scopeId } = parseScope(options.flags);
      const reason = parseReason(options.flags);
      const result = await resolveApi(options).enable({
        product,
        scope,
        scopeId,
        reason,
      });
      if (!result.ok) return fail(options, result);
      return emit(
        options,
        result.data,
        `Re-enabled guest verification for ${product} (${scope}${scopeId ? ` ${scopeId}` : ''}). Revoked ${result.data.revokedCount} override(s).`
      );
    }

    throw new UsageError(
      'Unknown guest-verification action. Use status, disable, or enable.'
    );
  } catch (error) {
    if (error instanceof UsageError) {
      process.exitCode = GUEST_VERIFICATION_EXIT.usage;
      emit(options, { error: error.message }, `Error: ${error.message}`);
      return;
    }
    throw error;
  }
}

export function guestVerificationHelp() {
  return `Guest verification staff overrides (verified @tuturuuu.com root staff only)

  ttr guest-verification status [--product meet] [--include-expired] [--audit-limit N] [--json]
  ttr guest-verification disable --product meet [--ws <wsId> | --room <roomId>] [--for 2h] --reason "<reason>" [--json]
  ttr guest-verification enable --product meet [--ws <wsId> | --room <roomId>] --reason "<reason>" [--json]

Default posture is ON (guest verification required). Every disable override requires
a reason and mandatory expiry (default 2h, min 5m, max 24h) and auto-reverts at expiry.
Every change is audit-logged with actor, scope, reason, and timestamp.
`;
}
