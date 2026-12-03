import * as activities from './live-activities-analysis';
import { retainMiraAnswerAdmissions } from './room-mira-attendee';
import { admitProactiveMira, type MeetProactiveState } from './meet-proactive';
import { z } from 'zod';
import { meetClassFeatures } from './class-features';
import {
  hasMeetAssistantMention,
  MEET_ASSISTANT_USER_ID,
} from './assistant-mentions';
import {
  type AssistantReview,
  assistantReviewCommand,
} from './assistant-review';
import type {
  MeetRealtimeServerMessage,
  MeetRealtimeTokenPayload,
  MeetRoomSnapshot,
} from './index';
import {
  isPersonalChatReceiptCommand,
  type PersonalChatReceipts,
  personalChatReceipt,
  personalChatReceiptCommand,
} from './personal-chat-receipts';
import type { RoomBreakouts } from './room-breakouts';
import type { RoomWhiteboard } from './room-whiteboard';
import { roomBudgetSummary } from './room-budget';
import { retainRoomChat } from './room-chat';
import { applyRoomDocuments, type RoomDocumentsState } from './room-documents';
import { applyRoomForms, type MeetRoomFormsEnv } from './room-forms';
import { applyRoomRestore } from './room-lifecycle';
import { applyRoomLive, type RoomLiveState } from './room-live';
import { applyLiveSharing } from './room-live-sharing';
import {
  applyLiveUsage,
  type RoomLiveUsage,
  summarizeLiveUsage,
} from './room-live-usage';
import { applyRoomBoardAccess } from './room-board-access';
import { applyRoomTitle } from './room-title';
import { applyRoomProgramming } from './room-programming';
import {
  applyRoomPolls,
  pollRoomCommandSchema,
  type RoomPoll,
} from './room-polls';
import {
  applyRoomQuizArena,
  quizArenaRoomCommandSchema,
} from './room-quiz-arena';
import type { RoomProgrammingMira } from './room-programming-mira';
import type { RoomRecording } from './room-recording';
import type { MeetAccountAlias } from './room-viewer-identity';
import {
  applySameRoomTelemetryService,
  summarizeSameRoomAudioTelemetry,
} from './room-same-room-telemetry';
import { summarizeRoomUsage } from './room-usage';
import { transcriptionClientSnapshot } from './transcription';
import { locksClientTranscription } from './room-self-capture-state';
import type { MiraRoomState } from './room-mira-consent';
import { applyPrivateMira, type MiraPrivateState } from './room-mira-private';
import {
  applyMiraShare,
  type MiraSharePending,
  type MiraShareState,
  pruneMiraShares,
  withMiraShareStatus,
} from './room-mira-share';
import { isRoomAccessRevoked } from './room-admission-policy';
import { isGuestRemovalBlocked } from './room-removed-guests';
import {
  applyRoomAttachment,
  isRoomAttachmentCommand,
  type RoomAttachment,
  roomAttachmentCommands,
} from './room-attachments';

import type { MeetTranscriptState } from './room-transcript-consent';
export type { RoomAttachment } from './room-attachments';
export type RoomChatMessage = Extract<
  MeetRealtimeServerMessage,
  { type: 'chat.message' }
>;
export type RoomServiceState = MeetRoomSnapshot & {
  externalClassInitialized?: true;
  documents?: RoomDocumentsState;
  polls?: RoomPoll[];
  whiteboard?: RoomWhiteboard;
  breakouts?: RoomBreakouts;
  miraPrivate?: MiraPrivateState;
  miraShares?: MiraShareState;
  /** Shared tutor chat for the next storage write; stripped before persist. */
  miraSharePending?: MiraSharePending;
  miraRoom?: MiraRoomState;
  miraProactive?: MeetProactiveState;
  miraSearch?: { searches: Array<{ accountId: string; at: number }> };
  transcriptConsent?: MeetTranscriptState;
  programmingMira?: RoomProgrammingMira;
  personalChatReceipts?: PersonalChatReceipts;
  chat?: RoomChatMessage[];
  liveAssistant?: RoomLiveState;
  liveUsage?: Record<string, RoomLiveUsage>;
  liveShares?: Record<
    string,
    { ownerId: string; expiresAt: number; sequence: number }
  >;
  attachments?: Record<string, RoomAttachment>;
  aiRequests?: Record<
    string,
    {
      userId: string;
      status: 'pending' | 'done' | 'failed';
      review?: AssistantReview;
      startedAt?: number;
      miraAttendeeRevision?: number;
      miraRoomModeRevision?: number;
      costUsd?: number | null;
      miraRoomAcceptance?: number;
      miraRoomSources?: Record<string, number>;
      /** Active room Mira provider requests: lease id -> admitted at. */
      miraDispatches?: Record<string, number>;
      /** Unmentioned question answered without an @mira mention. */
      proactive?: true;
    }
  >;
};
const roomCommand = z.union([
  assistantReviewCommand,
  personalChatReceiptCommand,
  z.discriminatedUnion('action', [
    z.object({ action: z.literal('read') }),
    z.object({
      action: z.literal('transcription.speaker'),
      accountId: z.uuid(),
    }),
    z.object({ action: z.literal('ai.review.list') }),
    z.object({ action: z.literal('costs') }),
    z.object({ action: z.literal('recording.list') }),
    ...roomAttachmentCommands,
    z.object({
      action: z.literal('recording.save'),
      sessionId: z.uuid(),
      path: z.string().trim().min(1).max(1024),
      storageWsId: z.uuid(),
    }),
    z.object({ action: z.literal('recording.read'), sessionId: z.uuid() }),
    z.object({ action: z.literal('recording.authorize'), sessionId: z.uuid() }),
    z.object({ action: activities.activityAction }),
    z.object({
      action: z.literal('ai.reserve'),
      messageId: z.string().max(200),
      proactive: z.literal(true).optional(),
      search: z.literal(true).optional(),
    }),
    z.object({
      action: z.literal('ai.finish'),
      messageId: z.string().max(200),
      body: z.string().max(16000).optional(),
      costUsd: z.number().nonnegative().nullable().optional(),
    }),
  ]),
]);
const guestRemovalStatus = z.object({
  action: z.literal('guest.removal.status'),
  guestId: z.uuid().optional(),
});
const command = z.union([
  pollRoomCommandSchema.transform((message) => ({
    service: 'polls' as const,
    message,
  })),
  quizArenaRoomCommandSchema.transform((message) => ({
    service: 'quizArena' as const,
    message,
  })),
  roomCommand.transform((message) => ({ service: 'room' as const, message })),
]);
export type RoomServiceResult = {
  state: RoomServiceState;
  body: unknown;
  status?: number;
  retryAfterSeconds?: number;
  messages?: MeetRealtimeServerMessage[];
  directMessages?: { userId: string; message: MeetRealtimeServerMessage }[];
};

export function roomService(
  snapshot: RoomServiceState,
  token: MeetRealtimeTokenPayload,
  input: unknown,
  features = meetClassFeatures(),
  formsEnv: MeetRoomFormsEnv & { accountAlias?: MeetAccountAlias } = {}
): RoomServiceResult {
  const fail = (error: string, status = 403) => ({
    state: snapshot,
    body: { error },
    status,
  });
  if (!token.scopes.includes('meet:server')) return fail('Forbidden');
  // Shared tutor chat leaves room state as soon as it expires or its grant
  // stops holding; any room-service write after that persists the drop.
  snapshot = pruneMiraShares(snapshot);
  const removal = guestRemovalStatus.safeParse(input);
  if (removal.success) {
    const guestId = removal.data.guestId ?? token.accountId ?? token.userId;
    const accountId = token.accountId ?? token.userId;
    if (guestId !== accountId && token.role !== 'host')
      return fail('Forbidden');
    return {
      state: snapshot,
      body: isGuestRemovalBlocked(snapshot, guestId, Date.now()),
    };
  }
  const boardAccess = applyRoomBoardAccess(snapshot, token, input);
  if (boardAccess) return boardAccess;
  const title = applyRoomTitle(snapshot, token, input);
  if (title) return title;
  const sameRoomTelemetry = applySameRoomTelemetryService(
    snapshot,
    token,
    input
  );
  if (sameRoomTelemetry) return sameRoomTelemetry;
  const forms = applyRoomForms(snapshot, token, input, formsEnv);
  if (forms) return forms;
  const privateMira = applyPrivateMira(snapshot, token, input);
  if (privateMira)
    return withMiraShareStatus(
      { ...privateMira, state: pruneMiraShares(privateMira.state) },
      token,
      input
    );
  const share = applyMiraShare(snapshot, token, input);
  if (share) return share;
  const restored = applyRoomRestore(
    snapshot,
    token,
    input,
    Date.now(),
    features
  );
  if (restored) return restored;
  const live =
    applyRoomProgramming(snapshot, token, input) ??
    applyRoomDocuments(snapshot, token, input) ??
    applyLiveUsage(snapshot, token, input) ??
    applyRoomLive(snapshot, token, input) ??
    applyLiveSharing(snapshot, token, input);
  if (live) return live;
  const parsed = command.safeParse(input);
  if (!parsed.success) return fail('Invalid request', 400);
  if (parsed.data.service === 'polls')
    return applyRoomPolls(snapshot, token, parsed.data.message);
  if (parsed.data.service === 'quizArena')
    return applyRoomQuizArena(
      snapshot,
      token,
      parsed.data.message,
      formsEnv.accountAlias
    );
  const accountId = token.accountId ?? token.userId;
  const admitted = Object.values(snapshot.presence).some(
    (person) => (person.accountId ?? person.userId) === accountId
  );
  // Membership counts until the host removes or denies this account.
  const approved =
    admitted ||
    !!snapshot.approved?.[accountId] ||
    (token.scopes.includes('meet:workspace-member') &&
      !isRoomAccessRevoked(snapshot, accountId));
  const admin = token.role === 'host';
  const { message } = parsed.data;
  // Manager checks live with the actions; a run's release and finish
  // settle even after its requester left or the meeting ended.
  if (activities.isActivityAction(message))
    return activities.activityReply(input, snapshot, token, admitted);
  if (message.action === 'transcription.speaker') {
    if (!admin) return fail('Only the host can attribute transcription');
    if (locksClientTranscription(snapshot))
      return fail('Per-speaker sessions attribute speakers on the server', 409);
    const known =
      message.accountId === accountId ||
      !!snapshot.approved?.[message.accountId] ||
      Object.values(snapshot.presence).some(
        (person) => (person.accountId ?? person.userId) === message.accountId
      );
    if (!known) return fail('Unknown audio source');
    return { state: snapshot, body: { accountId: message.accountId } };
  }
  if (isPersonalChatReceiptCommand(message)) {
    const result = personalChatReceipt(
      snapshot.personalChatReceipts,
      accountId,
      message
    );
    return {
      state: { ...snapshot, personalChatReceipts: result.receipts },
      body: result.body,
      status: result.status,
    };
  }
  if (message.action === 'ai.review.list')
    return {
      state: snapshot,
      body: Object.entries(snapshot.aiRequests ?? {}).flatMap(
        ([id, request]) =>
          request.userId === accountId &&
          request.review &&
          ['ready', 'executing'].includes(request.review.status)
            ? [{ id, status: request.review.status }]
            : []
      ),
    };
  if (message.action === 'recording.authorize') {
    const record = snapshot.recordings?.find(
      (r) => r.sessionId === message.sessionId && r.ownerAccountId === accountId
    );
    return record
      ? { state: snapshot, body: { ok: true, saved: !!record.path } }
      : fail('Recording unavailable', 409);
  }
  if (message.action === 'recording.save') {
    const record = snapshot.recordings?.find(
      (r) => r.sessionId === message.sessionId && r.ownerAccountId === accountId
    );
    if (!record) return fail('Recording unavailable', 409);
    if (record.path)
      return record.path === message.path &&
        record.storageWsId === message.storageWsId
        ? { state: snapshot, body: { ok: true } }
        : fail('Recording unavailable', 409);
    const recordings = snapshot.recordings!.map((r) =>
      r === record
        ? {
            ...record,
            path: message.path,
            storageWsId: message.storageWsId,
            status: 'ready' as const,
            endedAt: new Date().toISOString(),
          }
        : r
    );
    return { state: { ...snapshot, recordings }, body: { ok: true } };
  }
  if (message.action === 'recording.list') {
    if (!admin && !(approved && snapshot.settings?.shareRecordings))
      return fail('Recording access is disabled');
    return {
      state: snapshot,
      body: {
        recordings: (snapshot.recordings ?? []).map(
          ({ sessionId, startedAt, endedAt, status }) => ({
            sessionId,
            startedAt,
            endedAt,
            status,
          })
        ),
      },
    };
  }
  if (message.action === 'recording.read') {
    if (!admin && !(approved && snapshot.settings?.shareRecordings))
      return fail('Recording access is disabled');
    const record = snapshot.recordings?.find(
      (r) => r.sessionId === message.sessionId && r.status === 'ready'
    );
    return record
      ? { state: snapshot, body: record }
      : fail('Recording unavailable', 404);
  }
  if (message.action === 'costs') {
    if (!admin) return fail('Forbidden');
    return {
      state: snapshot,
      body: {
        budget: roomBudgetSummary(snapshot),
        cloudflare: summarizeRoomUsage(snapshot.usage),
        live: summarizeLiveUsage(snapshot.liveUsage),
        miraRequests: Object.values(snapshot.aiRequests ?? {}).length,
        miraCostUsd: Object.values(snapshot.aiRequests ?? {}).reduce(
          (sum, r) => sum + (r.costUsd ?? 0),
          0
        ),
        miraUnpriced: Object.values(snapshot.aiRequests ?? {}).filter(
          (r) => r.costUsd == null
        ).length,
        sameRoomAudio: summarizeSameRoomAudioTelemetry(
          snapshot.sameRoomAudioTelemetry,
          snapshot.sameRoomAudioGroups
        ),
      },
    };
  }
  if (message.action === 'read') {
    if (!admitted && !admin) return fail('Join the meeting first');
    return {
      state: snapshot,
      body: {
        ...transcriptionClientSnapshot(snapshot, token.userId),
        chat: snapshot.chat ?? [],
        settings: snapshot.settings ?? { shareNotes: false },
        recording: snapshot.recording,
        recordings:
          admin || snapshot.settings?.shareRecordings
            ? (snapshot.recordings ?? []).map(
                ({ sessionId, startedAt, endedAt, status }: RoomRecording) => ({
                  sessionId,
                  startedAt,
                  endedAt,
                  status,
                })
              )
            : [],
        ...(admin
          ? {
              aiRequests: Object.fromEntries(
                Object.entries(snapshot.aiRequests ?? {}).map(
                  ([id, { review: _, ...request }]) => [id, request]
                )
              ),
              budget: roomBudgetSummary(snapshot),
              cloudflare: summarizeRoomUsage(snapshot.usage),
            }
          : {}),
      },
    };
  }
  if (isRoomAttachmentCommand(message))
    return applyRoomAttachment(snapshot, message, {
      accountId,
      admin,
      admitted,
    });
  if (
    ![
      'ai.finish',
      'ai.review.save',
      'ai.review.get',
      'ai.review.discard',
    ].includes(message.action) &&
    (!admitted || snapshot.ended)
  )
    return fail('Join the active meeting first');
  if (message.action === 'ai.reserve') {
    const now = Date.now();
    const requests = retainMiraAnswerAdmissions(snapshot, now);
    if (
      Object.values(requests).some(
        (request) =>
          request.userId === accountId &&
          request.status === 'pending' &&
          (request.startedAt === undefined || now - request.startedAt < 120000)
      )
    )
      return fail('Assistant request already in progress', 409);
    if (Object.keys(requests).length >= 1000)
      return fail('Room assistant limit reached', 409);
    const proactive =
      message.proactive &&
      admitProactiveMira(snapshot, accountId, message.messageId, now);
    if (proactive && !proactive.ok)
      return fail(proactive.error, proactive.status);
    const original = snapshot.chat?.find(
      (m) =>
        m.id === message.messageId &&
        (m.accountId ?? m.userId) === accountId &&
        (proactive || hasMeetAssistantMention(m.body))
    );
    if (!original) return fail('Mention not found', 404);
    if (snapshot.aiRequests?.[message.messageId])
      return fail('Assistant already requested', 409);
    const state = {
      ...snapshot,
      ...(proactive ? { miraProactive: proactive.state } : {}),
      aiRequests: {
        ...requests,
        [message.messageId]: {
          userId: accountId,
          status: 'pending' as const,
          startedAt: now,
          miraRoomModeRevision: snapshot.miraAttendee?.revision ?? 0,
          ...(proactive ? { proactive: true as const } : {}),
        },
      },
    };
    return {
      state,
      body: {
        chat: snapshot.chat?.slice(-40) ?? [],
        prompt: original.body,
      },
    };
  }
  const pending = snapshot.aiRequests?.[message.messageId];
  if (!pending || pending.userId !== accountId)
    return fail('Assistant request unavailable', 409);
  if (message.action.startsWith('ai.review.')) {
    const parsedReview = assistantReviewCommand.parse(message);
    if (parsedReview.action === 'ai.review.get') {
      return pending.review
        ? {
            state: snapshot,
            body:
              pending.review.status === 'executing' &&
              (pending.status === 'failed' ||
                Date.now() - (pending.startedAt ?? 0) > 120000)
                ? { ...pending.review, status: 'interrupted' }
                : pending.review,
          }
        : fail('Review unavailable', 404);
    }
    if (parsedReview.action === 'ai.review.save') {
      if (
        pending.review?.status === 'ready' &&
        pending.review.continuation === parsedReview.review.continuation
      )
        return { state: snapshot, body: pending.review };
      if (
        pending.status !== 'pending' ||
        (pending.review && pending.review.status !== 'executing')
      )
        return fail('Review is not being generated', 409);
      const otherReviews = Object.entries(snapshot.aiRequests ?? {}).filter(
        ([id, request]) =>
          id !== message.messageId &&
          request.review &&
          ['ready', 'executing'].includes(request.review.status)
      );
      const privateBytes =
        otherReviews.reduce(
          (sum, [, request]) =>
            sum +
            new TextEncoder().encode(request.review!.continuation).byteLength,
          0
        ) +
        new TextEncoder().encode(parsedReview.review.continuation).byteLength;
      if (otherReviews.length >= 4 || privateBytes > 400000)
        return fail(
          'Private review capacity reached. Finish existing reviews first.',
          409
        );
      const review: AssistantReview = {
        ...parsedReview.review,
        status: 'ready',
        revision: (pending.review?.revision ?? 0) + 1,
      };
      const costUsd =
        pending.costUsd === null || parsedReview.costUsd === null
          ? null
          : (pending.costUsd ?? 0) + parsedReview.costUsd;
      return {
        state: {
          ...snapshot,
          aiRequests: {
            ...snapshot.aiRequests,
            [message.messageId]: {
              ...pending,
              status: 'done',
              review,
              costUsd,
            },
          },
        },
        body: review,
      };
    }
    const review = pending.review;
    const canDiscardInterrupted =
      parsedReview.action === 'ai.review.discard' &&
      review?.status === 'executing' &&
      (pending.status === 'failed' ||
        Date.now() - (pending.startedAt ?? 0) > 120000);
    if (
      (!canDiscardInterrupted && review?.status !== 'ready') ||
      review?.revision !== parsedReview.revision
    )
      return fail('Review changed or already handled', 409);
    if (parsedReview.action === 'ai.review.claim') {
      if (
        Object.entries(snapshot.aiRequests ?? {}).some(
          ([id, request]) =>
            id !== message.messageId &&
            request.userId === accountId &&
            request.status === 'pending' &&
            (request.startedAt === undefined ||
              Date.now() - request.startedAt < 120000)
        )
      )
        return fail('Assistant request already in progress', 409);
      if (!review.approvals.length)
        return fail('No actions awaiting approval', 409);
      const claimed = { ...review, status: 'executing' as const };
      return {
        state: {
          ...snapshot,
          aiRequests: {
            ...snapshot.aiRequests,
            [message.messageId]: {
              ...pending,
              status: 'pending',
              startedAt: Date.now(),
              review: claimed,
            },
          },
        },
        body: claimed,
      };
    }
    if (parsedReview.action === 'ai.review.discard') {
      return {
        state: {
          ...snapshot,
          aiRequests: {
            ...snapshot.aiRequests,
            [message.messageId]: {
              ...pending,
              review: {
                ...review,
                continuation: '',
                text: '',
                approvals: [],
                status: 'discarded',
              },
            },
          },
        },
        body: { ok: true },
      };
    }
    if (review.approvals.length)
      return fail('Resolve pending actions before sharing', 409);
    if (!review.text.trim()) return fail('There is no answer to share', 409);
    const response: RoomChatMessage = {
      type: 'chat.message',
      retained: snapshot.settings?.saveChat !== false,
      id: crypto.randomUUID(),
      userId: MEET_ASSISTANT_USER_ID,
      displayName: 'Mira',
      assistant: true,
      body: review.text,
      createdAt: new Date().toISOString(),
    };
    return {
      state: {
        ...snapshot,
        chat: retainRoomChat([...(snapshot.chat ?? []), response]),
        aiRequests: {
          ...snapshot.aiRequests,
          [message.messageId]: {
            ...pending,
            review: { ...review, continuation: '', status: 'shared' },
          },
        },
      },
      body: { ok: true },
      messages: [response],
    };
  }
  if (message.action !== 'ai.finish')
    return fail('Invalid assistant action', 400);
  if (pending.status === 'done') return { state: snapshot, body: { ok: true } };
  if (pending.status !== 'pending')
    return fail('Assistant request unavailable', 409);
  const response: RoomChatMessage | undefined = message.body
    ? {
        type: 'chat.message',
        retained: snapshot.settings?.saveChat !== false,
        id: crypto.randomUUID(),
        userId: MEET_ASSISTANT_USER_ID,
        displayName: 'Mira',
        assistant: true,
        ...(pending.miraAttendeeRevision === undefined && !pending.proactive
          ? {}
          : { replyToMessageId: message.messageId }),
        ...(pending.proactive ? { proactive: true as const } : {}),
        body: message.body,
        createdAt: new Date().toISOString(),
      }
    : undefined;
  const state = {
    ...snapshot,
    aiRequests: {
      ...snapshot.aiRequests,
      [message.messageId]: {
        ...pending,
        status: response ? ('done' as const) : ('failed' as const),
        costUsd:
          pending.costUsd === null || message.costUsd === null
            ? null
            : (pending.costUsd ?? 0) + (message.costUsd ?? 0),
      },
    },
    chat: response
      ? retainRoomChat([...(snapshot.chat ?? []), response])
      : snapshot.chat,
  };
  return { state, body: { ok: true }, messages: response ? [response] : [] };
}
