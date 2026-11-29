import { z } from 'zod';
import { nextLiveActivityLimit } from './live-activity-rate';
import type { MeetRealtimeTokenPayload } from './primitives';
import type { RoomServiceResult, RoomServiceState } from './room-service';
import { upskiiPresentationKey } from './room-upskii-presentation';

const inputSchema = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('upskii.native.context'),
    presentationKey: z.string().min(1).max(192),
    review: z.boolean(),
  }),
  z.strictObject({
    action: z.literal('upskii.native.notify'),
    presentationKey: z.string().min(1).max(192),
    approvedAccountId: z.uuid().optional(),
  }),
]);

export function applyRoomUpskiiNative(
  state: RoomServiceState,
  token: MeetRealtimeTokenPayload,
  input: unknown,
  connected: ReadonlySet<string>,
  now = Date.now()
): RoomServiceResult | null {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return null;
  const args = parsed.data;
  const denied = {
    state,
    body: { error: 'Upskii access denied' },
    status: 403,
  };
  if (
    !token.scopes.includes('meet:server') ||
    token.guest ||
    state.ended ||
    (state.budget && now >= state.budget.expiresAt)
  )
    return denied;

  const account = token.accountId ?? token.userId;
  const participants = Object.values(state.presence).filter(
    (person) =>
      !person.guest &&
      connected.has(person.userId) &&
      !state.waiting[person.userId]
  );
  const actor = participants.find(
    (person) => (person.accountId ?? person.userId) === account
  );
  if (!actor) return denied;
  const canReview = token.role === 'host' && actor.role === 'host';

  const presentation = state.upskiiPresentation;
  if (
    !presentation ||
    upskiiPresentationKey(presentation) !== args.presentationKey
  )
    return { state, body: { error: 'Presentation changed' }, status: 409 };
  const presenter = participants.find(
    (person) => person.userId === presentation.presenterId
  );
  if (!presenter?.accountId) return denied;

  if (args.action === 'upskii.native.notify') {
    if (args.approvedAccountId && !canReview) return denied;
    const recipients = participants.filter(
      (person) =>
        person.role === 'host' ||
        (!!args.approvedAccountId &&
          person.accountId === args.approvedAccountId)
    );
    return {
      state,
      body: { ok: true },
      directMessages: recipients.map(({ userId }) => ({
        userId,
        message: {
          type: 'upskii.native.changed',
          reason: !args.approvedAccountId
            ? 'join_requested'
            : userId === actor.userId || state.presence[userId]?.role === 'host'
              ? 'updated'
              : 'join_approved',
        },
      })),
    };
  }

  if (args.review && !canReview) return denied;
  const limits = nextLiveActivityLimit(
    state.upskiiNativeLimits,
    account,
    now,
    24
  );
  if (!limits) return { state, body: { error: 'Rate limited' }, status: 429 };
  return {
    state: { ...state, upskiiNativeLimits: limits },
    body: {
      itemId: presentation.item.id,
      kind: presentation.item.kind,
      presenterAccountId: presenter.accountId,
      canReview,
    },
  };
}
