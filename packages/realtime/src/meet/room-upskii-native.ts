import { z } from 'zod';
import type { ActorLimitBuckets } from './actor-rate-limit';
import type { MeetRealtimeTokenPayload } from './primitives';
import type { RoomServiceResult, RoomServiceState } from './room-service';
import { upskiiPresentationKey } from './room-upskii-presentation';

const operations = [
  'state',
  'join',
  'start',
  'submit',
  'approve',
  'recheck',
] as const;
type Operation = (typeof operations)[number];
type MeteredOperation = Exclude<Operation, 'recheck'>;

const windowMs = 60_000;
const actorLimit = 24;
const maxActors = 10_000;
const roomLimits = {
  state: 20_000,
  join: 10_000,
  start: 10_000,
  submit: 10_000,
  approve: 120,
};

/** A live room meters reads and per-actor attempts without snapshot writes. */
export function createUpskiiNativeAdmission() {
  const windows = new Map<
    MeteredOperation,
    {
      resetAt: number;
      count: number;
      actors: Map<string, number>;
    }
  >();
  const joinNoticeExpiries = new Map<string, number>();
  return (
    operation: MeteredOperation | 'join_notice',
    actor: string,
    now: number
  ) => {
    if (operation === 'join_notice') {
      if ((joinNoticeExpiries.get(actor) ?? 0) > now) return false;
      for (const [account, expiresAt] of joinNoticeExpiries) {
        if (expiresAt > now) break;
        joinNoticeExpiries.delete(account);
      }
      if (joinNoticeExpiries.size >= maxActors) return false;
      joinNoticeExpiries.set(actor, now + windowMs);
      return true;
    }
    let window = windows.get(operation);
    if (!window || now >= window.resetAt) {
      window = { resetAt: now + windowMs, count: 0, actors: new Map() };
      windows.set(operation, window);
    }
    const count = window.actors.get(actor);
    if (
      (count ?? 0) >= actorLimit ||
      (count === undefined && window.actors.size >= maxActors) ||
      window.count >= roomLimits[operation]
    )
      return false;
    window.actors.set(actor, (count ?? 0) + 1);
    window.count++;
    return true;
  };
}

function takeMutationBudget(
  previous: ActorLimitBuckets | undefined,
  operation: Exclude<MeteredOperation, 'state'>,
  now: number
) {
  const bucket = previous?.[operation];
  const current = bucket && now < bucket.resetAt ? bucket : undefined;
  if (current && current.count >= roomLimits[operation]) return null;
  // Persist one counter per mutation type. Read or start traffic cannot
  // occupy submission or approval capacity.
  return {
    ...previous,
    [operation]: {
      resetAt: current?.resetAt ?? now + windowMs,
      count: (current?.count ?? 0) + 1,
    },
  };
}

const inputSchema = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('upskii.native.context'),
    presentationKey: z.string().min(1).max(192),
    operation: z.enum(operations),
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
  admit: ReturnType<typeof createUpskiiNativeAdmission>,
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
  const isAdmitted = (person: RoomServiceState['presence'][string]) =>
    !person.guest &&
    connected.has(person.userId) &&
    !state.waiting[person.userId];
  const actor = Object.values(state.presence).find(
    (person) =>
      (person.accountId ?? person.userId) === account && isAdmitted(person)
  );
  if (!actor) return denied;
  const canReview = token.role === 'host' && actor.role === 'host';

  const presentation = state.upskiiPresentation;
  if (
    !presentation ||
    upskiiPresentationKey(presentation) !== args.presentationKey
  )
    return { state, body: { error: 'Presentation changed' }, status: 409 };
  const presenter = state.presence[presentation.presenterId];
  if (!presenter?.accountId || !isAdmitted(presenter)) return denied;

  const context = {
    itemId: presentation.item.id,
    kind: presentation.item.kind,
    presenterAccountId: presenter.accountId,
    canReview,
  };

  if (args.action === 'upskii.native.notify') {
    if (args.approvedAccountId && !canReview) return denied;
    if (!args.approvedAccountId && !admit('join_notice', account, now)) {
      return { state, body: context };
    }
    const recipients = Object.values(state.presence).filter(
      (person) =>
        isAdmitted(person) &&
        (person.role === 'host' ||
          (person.accountId === args.approvedAccountId &&
            !!args.approvedAccountId))
    );
    return {
      state,
      body: context,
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

  const operation = args.operation;
  if (operation === 'approve' && !canReview) return denied;

  const rateLimited = { state, body: { error: 'Rate limited' }, status: 429 };
  if (operation !== 'recheck' && !admit(operation, account, now))
    return rateLimited;
  let next = state;
  if (operation !== 'state' && operation !== 'recheck') {
    const budget = takeMutationBudget(
      state.upskiiNativeMutationBudget,
      operation,
      now
    );
    if (!budget) return rateLimited;
    next = { ...state, upskiiNativeMutationBudget: budget };
  }
  return { state: next, body: context };
}
