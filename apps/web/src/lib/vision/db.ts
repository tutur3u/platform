import 'server-only';

import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { type VisionCode, VisionError } from './response';

type Answer = { status: string; revision?: number; photos?: string[] };
type Rpc = {
  schema(name: 'private'): {
    rpc(
      name: string,
      args: Record<string, unknown>
    ): PromiseLike<{ data: unknown; error: { code?: string } | null }>;
  };
};

/** The tables aren't there yet, so the website can go live before them. */
const MISSING = [
  'PGRST106',
  'PGRST202',
  'PGRST205',
  '3F000',
  '42883',
  '42P01',
];

/**
 * Runs one of the functions of the migration `vision_boards`. Each checks the owner
 * again itself, in the same transaction.
 */
export async function visionCall(
  name: string,
  args: Record<string, unknown>
): Promise<unknown> {
  const admin = (await createAdminClient({ noCookie: true })) as unknown as Rpc;
  const { data, error } = await admin.schema('private').rpc(name, args);
  if (error) {
    if (MISSING.includes(error.code ?? '')) throw new VisionError('not_ready');
    throw error;
  }
  return data;
}

const REFUSALS: readonly string[] = [
  'not_found',
  'different',
  'newer',
  'in_trash',
  'not_in_trash',
  'erased',
  'photos_missing',
  'full',
] satisfies VisionCode[];

/** As `visionCall`, for a function that answers with a status. */
export async function visionAsk<T extends object>(
  name: string,
  args: Record<string, unknown>
): Promise<Answer & T> {
  const answer = (await visionCall(name, args)) as (Answer & T) | null;
  if (typeof answer?.status !== 'string') throw new VisionError('try_again');
  const { status, revision, photos } = answer;
  if (REFUSALS.includes(status))
    throw new VisionError(status as VisionCode, { revision, photos });
  return answer;
}
