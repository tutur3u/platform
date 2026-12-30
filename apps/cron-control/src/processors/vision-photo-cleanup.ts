import { withinDeadline } from './deadline';
import { type PrivateRpcResult, postPrivateRpc } from './maintenance-rpc';
import type { ProcessorContext, ProcessorResult } from './types';

// Removes the files of vision board photos that nothing needs any more. The claim
// function also ends boards after 30 days in the trash and photos after 7 days
// without a board. Every page claims at most 50 exact names, removes these files in
// one call and then forgets the names. The bucket is never listed, and nothing is
// removed by folder. A page that stops between its steps is claimed again after ten
// minutes, and both steps can be repeated.
//
// VISION_PHOTO_CLEANUP_MODE: 'delete' runs it, anything else makes no call at all.

export const VISION_CLAIM_RPC = 'vision_claim_removals';
export const VISION_FORGET_RPC = 'vision_forget_removals';
/** Fixed by the claim function. */
export const VISION_CLAIM_LIMIT = 50;
export const VISION_MAX_PAGES = 4;
const BUCKET = 'workspaces';
// One name is about 160 bytes.
const CLAIM_RESPONSE_BYTES = 16 * 1024;
const REQUEST_TIMEOUT_MS = 15_000;
const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const NAME = new RegExp(
  `^${UUID}/\\.tuturuuu/vision/${UUID}-[0-9a-f]{32}\\.webp$`,
  'u'
);

function claimedNames({ value }: { value: unknown }): string[] | 'wrong' {
  if (!Array.isArray(value) || value.length > VISION_CLAIM_LIMIT)
    return 'wrong';
  const names = value.map((row) => (row as { object_key?: unknown } | null)?.object_key);
  // All or nothing: with one wrong name none of them can be trusted.
  return names.every(
    (name): name is string => typeof name === 'string' && NAME.test(name)
  )
    ? names
    : 'wrong';
}

/** Tells the root operators, once a day. Never which file it was about. */
async function alert(context: ProcessorContext, why: string) {
  console.error('Vision photo clean-up stopped', { why });
  const day = new Date(context.now()).toISOString().slice(0, 10);
  try {
    await postPrivateRpc(context, 'send_root_operator_alert', {
      p_kind: 'vision.photo_cleanup',
      p_dedupe_key: `vision-photo-cleanup:${why}:${day}`,
      p_title: 'Vision board clean-up stopped',
      p_description:
        'The list of photo files to remove holds something that must not be removed. Nothing of this round was removed.',
      p_data: { why },
      p_permissions: ['view_infrastructure'],
      p_priority: 'high',
    });
  } catch {
    // The failed outcome is recorded either way.
  }
}

async function removeFiles(context: ProcessorContext, names: string[]) {
  const { SUPABASE_SECRET_KEY: key, SUPABASE_URL: origin } = context.env;
  const timeout = AbortSignal.timeout(
    Math.max(1, Math.min(REQUEST_TIMEOUT_MS, context.deadline - context.now()))
  );
  const response = await withinDeadline(context, () =>
    context.fetch(new URL(`/storage/v1/object/${BUCKET}`, origin), {
      method: 'DELETE',
      headers: {
        apikey: key,
        // Only an older key is a bearer token as well.
        ...(key.startsWith('sb_') ? {} : { Authorization: `Bearer ${key}` }),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ prefixes: names }),
      redirect: 'manual',
      signal: context.signal
        ? AbortSignal.any([context.signal, timeout])
        : timeout,
    })
  );
  void response.body?.cancel().catch(() => undefined);
  return response.ok;
}

export async function cleanupVisionPhotos(
  context: ProcessorContext
): Promise<ProcessorResult> {
  if (context.env.VISION_PHOTO_CLEANUP_MODE !== 'delete')
    return { detail: { off: 1 }, outcome: 'ok' };
  const detail: Record<string, number> = { claimed: 0, removed: 0, pages: 0 };
  const mayGoOn = () => withinDeadline(context, context.fence);

  for (let page = 0; page < VISION_MAX_PAGES; page++) {
    if (!(await mayGoOn())) return { detail, outcome: 'stopped' };
    let claimed: PrivateRpcResult;
    try {
      claimed = await postPrivateRpc(
        context,
        VISION_CLAIM_RPC,
        {},
        CLAIM_RESPONSE_BYTES,
        { readErrorCode: true }
      );
    } catch {
      return { detail, outcome: 'unknown' };
    }
    if (claimed.kind === 'http') {
      // The tables come with a later migration than this job.
      if (claimed.code === 'PGRST202')
        return { detail: { ...detail, not_ready: 1 }, outcome: 'ok' };
      // The claim function found a photo in use on the list.
      if (claimed.code === '55000') await alert(context, 'in_use');
      return { detail, outcome: 'failed' };
    }
    if (claimed.kind !== 'ok') return { detail, outcome: 'unknown' };
    const names = claimedNames(claimed);
    if (names === 'wrong') {
      await alert(context, 'wrong_name');
      return { detail, outcome: 'failed' };
    }
    if (!names.length) break;
    detail.pages += 1;
    detail.claimed += names.length;

    for (const step of [
      () => removeFiles(context, names),
      async () =>
        (
          await postPrivateRpc(context, VISION_FORGET_RPC, {
            p_object_keys: names,
          })
        ).kind === 'ok',
    ]) {
      if (!(await mayGoOn())) return { detail, outcome: 'stopped' };
      try {
        if (!(await step())) return { detail, outcome: 'failed' };
      } catch {
        return { detail, outcome: 'unknown' };
      }
    }
    detail.removed += names.length;
    if (names.length < VISION_CLAIM_LIMIT) break;
    if (page + 1 === VISION_MAX_PAGES)
      return { detail: { ...detail, capped: 1 }, outcome: 'degraded' };
  }
  return { detail, outcome: 'ok' };
}
