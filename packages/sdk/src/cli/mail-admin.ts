import type { InternalApiClientOptions } from '@tuturuuu/internal-api/client';
import {
  grantManagedMailboxMember,
  inspectManagedMailbox,
  mailAdminRequest,
  mailRedeliverRequest,
  redeliverCatchAllMail,
} from '@tuturuuu/internal-api/mail-admin';
import { getClient } from './account-group';
import { type FlagValue, getFlag } from './args';
import { readCommandConfig } from './command-config';

/**
 * Redelivery runs in the Mail app. The CLI bearer is only ever sent to the Mail
 * origin that pairs with the configured platform origin.
 */
export function mailOriginFor(platformBaseUrl: string | undefined) {
  const url = new URL(platformBaseUrl ?? 'https://tuturuuu.com');
  if (url.origin === 'https://tuturuuu.com') return 'https://mail.tuturuuu.com';
  if (url.origin === 'https://tuturuuu.localhost')
    return 'https://mail.tuturuuu.localhost';
  if (url.origin === 'http://localhost:7803') return 'http://localhost:7820';
  throw new Error('No Mail origin is known for this platform base URL.');
}

async function runRedeliver(
  address: string | undefined,
  flags: Record<string, FlagValue>,
  getOptions: (baseUrl?: string) => InternalApiClientOptions
) {
  const number = (name: string) => {
    const value = getFlag(flags, name);
    if (value === undefined) return undefined;
    return /^\d{1,3}$/u.test(value) ? Number(value) : Number.NaN;
  };
  if (
    (flags.apply !== undefined && flags.apply !== true) ||
    (flags['dry-run'] !== undefined && flags['dry-run'] !== true) ||
    (flags.apply === true && flags['dry-run'] === true)
  ) {
    throw new Error(
      'Use bare --apply and --dry-run flags. --apply and --dry-run are mutually exclusive.'
    );
  }
  const request = mailRedeliverRequest.safeParse({
    address,
    apply: flags.apply === true,
    expected: number('expect'),
    limit: number('limit'),
  });
  if (!request.success) {
    throw new Error(
      'Use an exact @tuturuuu.com address. --apply needs --expect <n> from the dry run; --limit is 1-100.'
    );
  }
  const options = getOptions(mailOriginFor(getOptions().baseUrl));
  const report = await redeliverCatchAllMail(request.data, options);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}

export async function runMailAdmin(
  positionals: string[],
  flags: Record<string, FlagValue>,
  getOptions: (baseUrl?: string) => InternalApiClientOptions
) {
  const [group, command, address] = positionals;
  if (
    command === 'redeliver' &&
    positionals.length === 3 &&
    group === 'admin' &&
    Object.keys(flags).every((key) =>
      [
        'apply',
        'dry-run',
        'expect',
        'json',
        'limit',
        'no-update-check',
      ].includes(key)
    )
  ) {
    return runRedeliver(address, flags, getOptions);
  }
  const allowed =
    command === 'grant'
      ? [
          'apply',
          'dry-run',
          'ensure-owner',
          'json',
          'member',
          'no-update-check',
        ]
      : ['json', 'no-update-check'];
  if (
    positionals.length !== 3 ||
    group !== 'admin' ||
    (command !== 'inspect' && command !== 'grant') ||
    Object.keys(flags).some((key) => !allowed.includes(key))
  ) {
    throw new Error(
      'Usage: ttr mail admin inspect <address>, ttr mail admin grant <address> --member <user> [--ensure-owner] [--apply], or ttr mail admin redeliver <address> [--apply --expect <n>] [--limit <n>]'
    );
  }
  if (
    (flags.apply !== undefined && flags.apply !== true) ||
    (flags['ensure-owner'] !== undefined && flags['ensure-owner'] !== true) ||
    (flags['dry-run'] !== undefined && flags['dry-run'] !== true) ||
    (flags.apply === true && flags['dry-run'] === true)
  ) {
    throw new Error(
      'Use bare --apply, --ensure-owner, and --dry-run flags. --apply and --dry-run are mutually exclusive.'
    );
  }

  const request = mailAdminRequest.safeParse(
    command === 'inspect'
      ? { operation: 'inspect', address }
      : {
          operation: 'grant',
          address,
          member: getFlag(flags, 'member'),
          apply: flags.apply === true,
          ensureOwner: flags['ensure-owner'] === true,
        }
  );
  if (!request.success) {
    throw new Error(
      'Use an exact @tuturuuu.com address and, for grant, a member Auth UUID or login email.'
    );
  }

  const input = request.data;
  const options = getOptions();
  const result =
    input.operation === 'inspect'
      ? await inspectManagedMailbox(input.address, options)
      : await grantManagedMailboxMember(input, options);
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

export async function runMailCli(
  positionals: string[],
  flags: Record<string, FlagValue>
) {
  const config = await readCommandConfig(flags);
  await runMailAdmin(positionals, flags, (baseUrl) =>
    getClient(config).getClientOptions(baseUrl)
  );
}
