import type { InternalApiClientOptions } from '@tuturuuu/internal-api/client';
import {
  grantManagedMailboxMember,
  inspectManagedMailbox,
  mailAdminRequest,
} from '@tuturuuu/internal-api/mail-admin';
import { getClient } from './account-group';
import { type FlagValue, getFlag } from './args';
import { readCommandConfig } from './command-config';

export async function runMailAdmin(
  positionals: string[],
  flags: Record<string, FlagValue>,
  getOptions: () => InternalApiClientOptions
) {
  const [group, command, address] = positionals;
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
      'Usage: ttr mail admin inspect <address> or ttr mail admin grant <address> --member <user> [--ensure-owner] [--apply]'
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
  await runMailAdmin(positionals, flags, () =>
    getClient(config).getClientOptions()
  );
}
