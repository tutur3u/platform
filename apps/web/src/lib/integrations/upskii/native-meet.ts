import 'server-only';

import { createHmac } from 'node:crypto';
import {
  type UpskiiNativeAction,
  upskiiNativeState,
} from '@tuturuuu/internal-api/upskii-native';
import { MeetCallAccessError } from '@tuturuuu/meet-core/features/call/lib/call-access';
import {
  callRoomService,
  type SignedInMeetCallAccess,
} from '@tuturuuu/meet-core/features/call/server/room-service';
import { readBoundedResponseBytes } from '@tuturuuu/utils/read-bounded-response';
import { z } from 'zod';
import { canUserLinkUpskii } from './access';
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
const providerResult = upskiiNativeState.extend({
  approvedAccountId: z.uuid().optional(),
});
type Link = Pick<ExternalAccountLinkRow, 'id' | 'external_subject' | 'user_id'>;

function linkedActor(link: Link) {
  return {
    linkId: link.id,
    upskiiUserId: link.external_subject,
    tuturuuuUserId: link.user_id,
  };
}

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
}) {
  const context = roomContext.parse(
    await callRoomService(access, {
      action: 'upskii.native.context',
      presentationKey,
      review: operation.action === 'approve',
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

  const presenter =
    context.presenterAccountId === access.user.id
      ? actor
      : await store.findActiveByUser(context.presenterAccountId);
  if (
    !presenter ||
    !presenter.scopes.includes(
      context.kind === 'lesson'
        ? 'upskii:lessons:read'
        : 'upskii:assessments:read'
    )
  )
    return { content: { kind: 'unavailable' }, requests: [] };

  if (
    presenter !== actor &&
    !(await canUserLinkUpskii(admin, presenter.user_id, {
      upskiiEmail: presenter.external_email,
    }))
  )
    return { content: { kind: 'unavailable' }, requests: [] };

  const body = JSON.stringify({
    version: 1,
    meetingId: access.meeting.id,
    presentationKey,
    item: { id: context.itemId, kind: context.kind },
    actor: linkedActor(actor),
    presenter: linkedActor(presenter),
    canReview: context.canReview,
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
      [403, 409, 429].includes(response.status) ? response.status : 503,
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
  const joined = operation.action === 'join' && content.kind === 'pending';
  const approved =
    operation.action === 'approve' && context.canReview && approvedAccountId;
  if (joined || approved) {
    try {
      await callRoomService(access, {
        action: 'upskii.native.notify',
        presentationKey,
        ...(approved ? { approvedAccountId: approved } : {}),
      });
    } catch {
      // The canonical operation has already succeeded. A sync failure must not
      // present it as a failed write or retry it.
      console.warn('Upskii Meet notification unavailable', {
        meetingId: access.meeting.id,
        action: operation.action,
      });
    }
  }
  return { content, requests: context.canReview ? requests : [] };
}
