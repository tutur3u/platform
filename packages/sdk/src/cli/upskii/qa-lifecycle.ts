import { z } from 'zod';
import { type ParsedArgs, getFlag } from '../args';
import { CliError } from '../cli-contracts';
import { assertQaRunLabel } from './http';
import {
  createUpskiiQaClient,
  type UpskiiQaClient,
  type UpskiiQaPurgeMode,
} from './qa-client';
import { requireQaBearer, type UpskiiQaDeps } from './qa-session';

async function purgeReceipt(
  client: UpskiiQaClient,
  userId: string,
  mode: UpskiiQaPurgeMode
) {
  try {
    return { result: await client.purge(userId, mode) };
  } catch (error) {
    return {
      error:
        error instanceof CliError
          ? {
              code: error.code,
              requestId: z.uuid().safeParse(error.requestId).data,
            }
          : { code: 'UPSKII_QA_PURGE_UNCONFIRMED' },
    };
  }
}

async function purgeAndVerify(client: UpskiiQaClient, userId: string) {
  // Read back even when the apply response is lost. A new apply is a separate
  // operator decision, especially when the server reports partial progress.
  const apply = await purgeReceipt(client, userId, 'apply');
  const verify = await purgeReceipt(client, userId, 'verify');
  return {
    userId,
    apply,
    verify,
    clean:
      verify.result?.userId === userId && verify.result.purge?.clean === true,
  };
}

export async function runUpskiiQaLifecycle(
  { flags, positionals }: ParsedArgs,
  deps: UpskiiQaDeps
) {
  const cleanup = positionals[0] === 'cleanup';
  const allowed = ['product', 'run', 'json', cleanup ? 'yes' : 'state'];
  if (
    positionals.length !== 1 ||
    Object.keys(flags).some((key) => !allowed.includes(key)) ||
    (flags.run !== undefined && typeof flags.run !== 'string') ||
    (flags.state !== undefined && typeof flags.state !== 'string') ||
    (flags.yes !== undefined && typeof flags.yes !== 'boolean')
  ) {
    throw new Error('Unsupported or missing Upskii QA list or cleanup option.');
  }

  const runLabel = getFlag(flags, 'run');
  if (runLabel !== undefined) assertQaRunLabel(runLabel);
  const state = cleanup ? 'expired' : getFlag(flags, 'state');
  if (state !== undefined && state !== 'active' && state !== 'expired') {
    throw new Error('Upskii QA --state must be active or expired.');
  }
  const apply = cleanup && flags.yes === true;
  if (apply && !runLabel) {
    throw new Error('Upskii QA cleanup --yes requires an exact --run label.');
  }
  const client = createUpskiiQaClient({
    command: cleanup ? 'qa cleanup' : 'qa list',
    env: 'prod',
    fetch: deps.fetch,
    token: await requireQaBearer(deps),
  });
  const page = await client.list({ runLabel, state });
  const summary = {
    product: 'upskii',
    runLabel,
    state,
    receiptId: page.receiptId,
    more: page.more,
    omitted: page.omitted,
    users: page.users,
  };
  if (!apply) {
    deps.write(
      JSON.stringify({ ...summary, ...(cleanup ? { mode: 'dry-run' } : {}) }) +
        '\n'
    );
    return;
  }

  // Check the entire page before issuing any mutation.
  if (
    page.omitted > 0 ||
    page.users.some(
      (user) =>
        !z.uuid().safeParse(user.userId).success ||
        user.runLabel !== runLabel ||
        user.state !== 'expired' ||
        !user.expiresAt ||
        !(Date.parse(user.expiresAt) <= deps.now())
    )
  ) {
    throw new Error('Upskii QA cleanup received an out-of-scope identity.');
  }

  const results = [];
  for (const { userId } of page.users) {
    results.push(await purgeAndVerify(client, userId));
  }
  const complete = !page.more && results.every((result) => result.clean);
  deps.write(
    JSON.stringify({ ...summary, mode: 'apply', complete, results }) + '\n'
  );
  if (!complete) {
    throw new Error(
      'Upskii QA cleanup is incomplete. Review the verification receipts and relist the run before any further apply.'
    );
  }
}
