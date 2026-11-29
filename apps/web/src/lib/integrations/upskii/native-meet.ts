import 'server-only';

import { createHmac } from 'node:crypto';
import {
  type UpskiiNativeAction,
  upskiiNativeState,
  type UpskiiNativeState,
} from '@tuturuuu/internal-api/upskii-native';
import { MeetCallAccessError } from '@tuturuuu/meet-core/features/call/lib/call-access';
import {
  callRoomService,
  type SignedInMeetCallAccess,
} from '@tuturuuu/meet-core/features/call/server/room-service';
import { readBoundedResponseBytes } from '@tuturuuu/utils/read-bounded-response';
import { z } from 'zod';
import { canUserLinkUpskii } from './access';
import {
  isUpskiiMeetMutationScope,
  isUpskiiReadScope,
  UPSKII_MEET_MUTATION_SCOPES,
} from './constants';
import { upskiiApiOrigin } from './content';
import {
  createExternalAccountLinkStore,
  type ExternalAccountLinkRow,
} from './link-store';

const providerPath = '/api/upskii/integrations/tuturuuu/v1/meet';
const roomContext = z.object({
  itemId: z.string().regex(/^[\w-]{1,128}$/u),
  kind: z.enum(['lesson', 'assessment']),
  presenterAccountId: z.uuid(),
  canReview: z.boolean(),
});
const providerResult = upskiiNativeState.omit({ allowedActions: true }).extend({
  approvedAccountId: z.uuid().optional(),
});
type Link = Pick<
  ExternalAccountLinkRow,
  'id' | 'external_subject' | 'external_email' | 'user_id' | 'scopes'
>;

function linkedActor(link: Link) {
  return {
    linkId: link.id,
    upskiiUserId: link.external_subject,
    tuturuuuUserId: link.user_id,
    scopes: [
      ...new Set(
        link.scopes.filter(
          (scope) =>
            isUpskiiReadScope(scope) || isUpskiiMeetMutationScope(scope)
        )
      ),
    ].sort(),
  };
}

function sameLink(before: Link, current: Link | null) {
  return (
    current !== null &&
    current.external_email === before.external_email &&
    JSON.stringify(linkedActor(before)) === JSON.stringify(linkedActor(current))
  );
}

const unavailable = {
  content: { kind: 'unavailable' },
  requests: [],
} satisfies UpskiiNativeState;

export function upskiiNativeConfig() {
  const secret = process.env.UPSKII_MEET_NATIVE_SECRET?.trim();
  return process.env.MEET_UPSKII_NATIVE_ENABLED === 'true' &&
    secret &&
    /^[A-Za-z0-9_-]{43,128}$/u.test(secret)
    ? { secret }
    : null;
}

export async function runUpskiiNative({
  access,
  admin,
  operation,
  presentationKey,
  secret,
  signal,
}: {
  access: SignedInMeetCallAccess;
  admin: Parameters<typeof createExternalAccountLinkStore>[0];
  operation: UpskiiNativeAction;
  presentationKey: string;
  secret: string;
  signal: AbortSignal;
}): Promise<UpskiiNativeState> {
  signal.throwIfAborted();
  const context = roomContext.parse(
    await callRoomService(access, {
      action: 'upskii.native.context',
      presentationKey,
      operation: operation.action,
    })
  );
  if (
    context.kind !== 'assessment' &&
    (operation.action === 'start' || operation.action === 'submit')
  )
    throw new MeetCallAccessError(409, 'No assessment is presented');

  const store = createExternalAccountLinkStore(admin);
  const actor = await store.findActiveByUser(access.user.id);
  if (
    !(await canUserLinkUpskii(
      admin,
      access.user.id,
      actor ? { upskiiEmail: actor.external_email } : undefined
    ))
  )
    return { content: { kind: 'early_access' }, requests: [] };
  if (!actor) return { content: { kind: 'link_required' }, requests: [] };

  const readScope =
    context.kind === 'lesson'
      ? 'upskii:lessons:read'
      : 'upskii:assessments:read';
  if (!actor.scopes.includes(readScope)) {
    if (operation.action === 'state') return unavailable;
    throw new MeetCallAccessError(403, 'Upskii access denied');
  }
  const allowedActions = (
    Object.keys(UPSKII_MEET_MUTATION_SCOPES) as Array<
      keyof typeof UPSKII_MEET_MUTATION_SCOPES
    >
  ).filter(
    (action) =>
      actor.scopes.includes(UPSKII_MEET_MUTATION_SCOPES[action]) &&
      (action !== 'approve' || context.canReview) &&
      ((action !== 'start' && action !== 'submit') ||
        context.kind === 'assessment')
  );
  if (
    operation.action !== 'state' &&
    !allowedActions.includes(operation.action)
  )
    throw new MeetCallAccessError(403, 'Upskii consent required');

  const presenter =
    context.presenterAccountId === access.user.id
      ? actor
      : await store.findActiveByUser(context.presenterAccountId);
  if (!presenter?.scopes.includes(readScope)) {
    if (operation.action === 'state') return unavailable;
    throw new MeetCallAccessError(403, 'Upskii access denied');
  }

  if (
    presenter !== actor &&
    !(await canUserLinkUpskii(admin, presenter.user_id, {
      upskiiEmail: presenter.external_email,
    }))
  ) {
    if (operation.action === 'state') return unavailable;
    throw new MeetCallAccessError(403, 'Upskii access denied');
  }

  const canReview = allowedActions.includes('approve');
  signal.throwIfAborted();
  const body = JSON.stringify({
    version: 1,
    meetingId: access.meeting.id,
    presentationKey,
    item: { id: context.itemId, kind: context.kind },
    actor: linkedActor(actor),
    presenter: linkedActor(presenter),
    canReview,
    operation,
  });
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const signature = createHmac('sha256', secret)
    .update(`v1\nPOST\n${providerPath}\n${timestamp}\n`)
    .update(body)
    .digest('base64url');
  const response = await fetch(new URL(providerPath, upskiiApiOrigin()), {
    method: 'POST',
    body,
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
      'X-Tuturuuu-Timestamp': timestamp,
      Authorization: `TuturuuuMeet v1=${signature}`,
    },
    redirect: 'error',
    signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new MeetCallAccessError(
      [400, 403, 409, 429].includes(response.status) ? response.status : 503,
      'Upskii activity unavailable'
    );
  }

  const bytes = await readBoundedResponseBytes({
    response,
    maxBytes: 768 * 1024,
  });
  const { content, requests, approvedAccountId } = providerResult.parse(
    JSON.parse(new TextDecoder().decode(bytes))
  );
  const committedSubmission =
    operation.action === 'submit' &&
    content.kind === 'assessment' &&
    content.attempt.status === 'submitted' &&
    content.attempt.id === operation.attemptId;
  if (operation.action === 'submit' && !committedSubmission)
    throw new MeetCallAccessError(503, 'Upskii submission unconfirmed');

  // No provider fields cross the browser boundary until live admission and
  // the signed grants have been checked again.
  try {
    signal.throwIfAborted();
    const links = presenter === actor ? [actor] : [actor, presenter];
    const stillEligible = await Promise.all(
      links.map(async (link) => {
        const [current, eligible] = await Promise.all([
          store.findActiveByUser(link.user_id),
          canUserLinkUpskii(admin, link.user_id, {
            upskiiEmail: link.external_email,
          }),
        ]);
        return eligible && sameLink(link, current);
      })
    );
    if (stillEligible.includes(false))
      throw new MeetCallAccessError(403, 'Upskii access changed');
    const joined = operation.action === 'join' && content.kind === 'pending';
    const approved =
      operation.action === 'approve' && canReview && approvedAccountId;
    const recheck = () =>
      callRoomService(access, {
        action: 'upskii.native.context',
        presentationKey,
        operation: 'recheck',
      });
    signal.throwIfAborted();
    const current = roomContext.parse(
      await (joined || approved
        ? callRoomService(access, {
            action: 'upskii.native.notify',
            presentationKey,
            ...(approved ? { approvedAccountId: approved } : {}),
          }).catch(() => {
            console.warn('Upskii Meet notification unavailable', {
              meetingId: access.meeting.id,
              action: operation.action,
            });
            signal.throwIfAborted();
            return recheck();
          })
        : recheck())
    );
    signal.throwIfAborted();
    if (
      current.itemId !== context.itemId ||
      current.kind !== context.kind ||
      current.presenterAccountId !== context.presenterAccountId ||
      (canReview && !current.canReview)
    )
      throw new MeetCallAccessError(403, 'Upskii access changed');
  } catch {
    if (committedSubmission)
      return { content: { kind: 'submission_received' }, requests: [] };
    return unavailable;
  }
  return { content, requests: canReview ? requests : [], allowedActions };
}
