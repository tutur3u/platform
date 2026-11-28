import { isIP } from 'node:net';
import { createInterface } from 'node:readline/promises';
import { getInfrastructureOrigin } from '../../platform-devbox-fleet';
import { getClient } from '../account-group';
import { CLI_EXIT, CliError } from '../cli-contracts';
import { resolveTuturuuuOrigins } from '../cli-env';
import { readCliConfig } from '../config';
import { getMfaFreshness, mfaRequiredError, stepUpCliSession } from '../mfa';

const egressEndpoints = [
  { family: 4, url: 'https://api.ipify.org' },
  { family: 6, url: 'https://api6.ipify.org' },
];

function validAddress(address: string) {
  return isIP(address) && !address.includes('%');
}

async function discoverEgress() {
  return Promise.all(
    egressEndpoints.map(async ({ family, url }) => {
      try {
        const response = await fetch(url, {
          credentials: 'omit',
          redirect: 'error',
          signal: AbortSignal.timeout(3000),
        });
        const ip = response.ok ? (await response.text()).trim() : '';
        return {
          family,
          ip: isIP(ip) === family && validAddress(ip) ? ip : null,
        };
      } catch {
        return { family, ip: null };
      }
    })
  );
}

async function confirmUnblock(
  addresses: string[],
  flags: Map<string, string | true>
) {
  if (flags.get('yes') === true) return;
  if (!process.stdin.isTTY || !process.stderr.isTTY || flags.has('json')) {
    throw new CliError({
      code: 'IP_OPERATOR_CONFIRMATION_REQUIRED',
      message: 'Review the target addresses and rerun with --yes to confirm.',
    });
  }
  const prompt = createInterface({
    input: process.stdin,
    output: process.stderr,
  });
  try {
    const answer = await prompt.question(
      `Unblock ${addresses.join(', ')}? [y/N] `
    );
    if (/^(?:y|yes)$/iu.test(answer.trim())) return;
  } finally {
    prompt.close();
  }
  throw new CliError({
    code: 'IP_OPERATOR_CANCELLED',
    message: 'Unblock cancelled.',
  });
}

export async function runIpOperator(
  [family, action, ip, ...rest]: string[],
  flags: Map<string, string | true>,
  write: (chunk: string) => void
) {
  const usage = () =>
    new CliError({
      code: 'INVALID_IP_OPERATOR_USAGE',
      message: 'Run ttr infra --help for IP operator usage.',
    });
  const path = '/api/v1/infrastructure/blocked-ips';
  const unblock = action === 'unblock';
  const self = flags.get('self') === true;
  const requested = ip === undefined ? [] : [ip, ...rest];
  const writeAction = action === 'block' || action === 'unblock';
  const isStatus = family === 'ratelimit' && action === 'status';
  const needsIp = action === 'block' || action === 'inspect';
  const allowed = new Set(['json', 'no-color']);
  if (action === 'list') allowed.add('ip');
  if (writeAction) allowed.add('reason');
  if (action === 'block') allowed.add('ttl');
  if (unblock) {
    allowed.add('self');
    allowed.add('yes');
  }
  if (
    (!isStatus &&
      !['list', 'inspect', 'whoami', 'self', 'block', 'unblock'].includes(
        action ?? ''
      )) ||
    (family !== 'ip' && !isStatus) ||
    (unblock
      ? self
        ? requested.length !== 0
        : requested.length === 0
      : requested.length !== (needsIp ? 1 : 0)) ||
    requested.some((address) => !validAddress(address)) ||
    [...flags.keys()].some((flag) => !allowed.has(flag))
  )
    throw usage();

  const address = ip ?? flags.get('ip');
  if (
    address !== undefined &&
    (typeof address !== 'string' || !isIP(address) || address.includes('%'))
  )
    throw usage();

  const reasonFlag = flags.get('reason');
  const reason = typeof reasonFlag === 'string' ? reasonFlag.trim() : '';
  const ttl = Number(flags.get('ttl'));
  if (writeAction && !reason) throw usage();
  if (
    action === 'block' &&
    (!Number.isSafeInteger(ttl) || ttl < 1 || ttl > 2592000)
  )
    throw usage();

  let config = await readCliConfig();
  if (
    !config.session?.accessToken ||
    !config.session.refreshToken ||
    (config.session.refreshExpiresAt &&
      config.session.refreshExpiresAt * 1000 <= Date.now())
  )
    throw new CliError({
      code: 'IP_OPERATOR_SIGN_IN_REQUIRED',
      message: 'Run ttr login and retry.',
      exitCode: CLI_EXIT.auth,
    });
  const configured = new URL(config.baseUrl);
  const hosted = configured.hostname === 'tuturuuu.com';
  const stagingHost = ['web.tutur3u.com', 'sandbox.web.tutur3u.com'].includes(
    configured.hostname
  );
  const origin = hosted
    ? 'https://tuturuuu.com'
    : stagingHost
      ? resolveTuturuuuOrigins(
          configured.hostname.startsWith('sandbox.') ? 'sandbox' : 'staging'
        ).admin
      : getInfrastructureOrigin(config.baseUrl);
  const target = new URL(origin);
  if (
    target.protocol !== 'https:' &&
    !['localhost', '127.0.0.1', '[::1]', 'infra.tuturuuu.localhost'].includes(
      target.hostname
    )
  )
    throw usage();

  let offeredStepUp = false;
  const offerStepUp = async () => {
    if (
      offeredStepUp ||
      flags.has('json') ||
      !process.stdin.isTTY ||
      !process.stdout.isTTY ||
      !process.stderr.isTTY
    ) {
      throw mfaRequiredError();
    }
    offeredStepUp = true;
    const prompt = createInterface({
      input: process.stdin,
      output: process.stderr,
    });
    let answer: string;
    try {
      answer = await prompt.question(
        'Open the browser to verify MFA now? [y/N] '
      );
    } finally {
      prompt.close();
    }
    if (!/^y(?:es)?$/iu.test(answer.trim())) throw mfaRequiredError();
    config = await stepUpCliSession(config);
  };
  if (
    writeAction &&
    !getMfaFreshness(config.session?.accessToken)?.freshForWrites
  ) {
    await offerStepUp();
  }
  const print = (result: unknown) =>
    write(
      `${JSON.stringify(result, null, flags.has('json') ? undefined : 2)}\n`
    );
  const request = async (
    mode: string,
    address?: string,
    mutation = false
  ): Promise<unknown> => {
    const { fetch: send } = getClient(config).getClientOptions(origin);
    const params = new URLSearchParams({ mode });
    if (address !== undefined) params.set('ip', address);
    let response: Response;
    try {
      response = await (send ?? fetch)(
        new URL(`${hosted ? '/admin' : ''}${path}?${params}`, origin),
        {
          method: mutation ? (unblock ? 'DELETE' : 'POST') : 'GET',
          redirect: 'error',
          signal: AbortSignal.timeout(15_000),
          ...(mutation
            ? {
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  ip_address: address,
                  reason,
                  ttl: action === 'block' ? ttl : undefined,
                }),
              }
            : {}),
        }
      );
    } catch (error) {
      if (
        error instanceof Error &&
        /^CLI session refresh failed: (?:400|401|403)$/u.test(error.message)
      )
        throw new CliError({
          code: 'IP_OPERATOR_SIGN_IN_REQUIRED',
          message: 'Run ttr login and retry.',
          exitCode: CLI_EXIT.auth,
        });
      throw new CliError({
        code: 'IP_OPERATOR_UNAVAILABLE',
        message:
          'Infrastructure request failed. Inspect current state before retrying a mutation.',
        exitCode: CLI_EXIT.unavailable,
      });
    }
    if (response.ok) {
      try {
        const result: unknown = await response.json();
        return result;
      } catch {
        throw new CliError({
          code: 'IP_OPERATOR_UNAVAILABLE',
          message:
            'Invalid infrastructure response. Inspect current state before retrying a mutation.',
          exitCode: CLI_EXIT.unavailable,
        });
      }
    }
    if (response.status === 403) {
      const body: unknown = await response.json().catch(() => null);
      const mfaRequired =
        body !== null &&
        typeof body === 'object' &&
        (('code' in body &&
          ['IP_OPERATOR_MFA_REQUIRED', 'MFA_REQUIRED', 'MFA_STALE'].includes(
            String(body.code)
          )) ||
          ('message' in body &&
            body.message ===
              'Recent MFA verification required. Sign in again.'));
      if (mfaRequired) {
        await offerStepUp();
        return request(mode, address, mutation);
      }
      throw new CliError({
        code: 'IP_OPERATOR_FORBIDDEN',
        message: 'Verified staff and infrastructure permission required.',
        exitCode: CLI_EXIT.auth,
      });
    }
    if (response.status === 401) {
      throw new CliError({
        code: 'IP_OPERATOR_SIGN_IN_REQUIRED',
        message: 'Run ttr login and retry.',
        exitCode: CLI_EXIT.auth,
      });
    }
    const notFound = response.status === 404;
    throw new CliError({
      code: notFound ? 'IP_OPERATOR_NOT_FOUND' : 'IP_OPERATOR_FAILED',
      message: notFound
        ? 'IP block not found.'
        : `Infrastructure request failed (HTTP ${response.status}). Inspect state before retrying a mutation.`,
      exitCode:
        notFound || response.status === 409
          ? CLI_EXIT.conflict
          : CLI_EXIT.unavailable,
    });
  };

  const egress = self || action === 'self' ? await discoverEgress() : [];
  const addresses =
    self || action === 'self'
      ? egress.flatMap(({ ip }) => (ip === null ? [] : [ip]))
      : [...new Set(requested)];
  if ((self || action === 'self') && !addresses.length) {
    throw new CliError({
      code: 'IP_OPERATOR_EGRESS_UNAVAILABLE',
      message:
        'Could not discover either egress address. Check connectivity or pass an explicit IP.',
      exitCode: CLI_EXIT.unavailable,
    });
  }
  if (unblock) await confirmUnblock(addresses, flags);

  if (!self && action !== 'self' && (!unblock || addresses.length === 1)) {
    print(
      await request(
        isStatus ? 'ratelimit' : writeAction ? 'list' : (action ?? 'list'),
        address,
        writeAction
      )
    );
    return CLI_EXIT.ok;
  }

  const results = [];
  let exitCode: number = CLI_EXIT.ok;
  for (const ip of addresses) {
    try {
      const result = await request('list', ip, unblock);
      if (unblock) {
        results.push({ ip, ok: true, result });
        continue;
      }
      if (
        result === null ||
        typeof result !== 'object' ||
        !('count' in result) ||
        typeof result.count !== 'number' ||
        !('edgeComplete' in result) ||
        typeof result.edgeComplete !== 'boolean'
      ) {
        throw new CliError({
          code: 'IP_OPERATOR_UNAVAILABLE',
          message: 'Invalid block status response.',
          exitCode: CLI_EXIT.unavailable,
        });
      }
      const blocked =
        result.count > 0 ? true : result.edgeComplete ? false : null;
      results.push({
        ip,
        ok: blocked !== null,
        blocked,
        edgeComplete: result.edgeComplete,
      });
      if (blocked === null && !exitCode) exitCode = CLI_EXIT.unavailable;
    } catch (error) {
      if (!(error instanceof CliError)) throw error;
      results.push({
        ip,
        ok: false,
        error: { code: error.code, message: error.message },
      });
      if (!exitCode) exitCode = error.exitCode;
    }
  }
  print({
    ok: exitCode === CLI_EXIT.ok,
    ...(egress.length ? { egress } : {}),
    results,
  });
  return exitCode;
}
