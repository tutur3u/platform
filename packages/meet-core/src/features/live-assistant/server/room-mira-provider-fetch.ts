import 'server-only';
import {
  type MeetGenerationStep,
  measureMeetGeneration,
} from '@tuturuuu/ai/meetings/chat-generation-usage';
import type { MeetChatModel } from '@tuturuuu/ai/meetings/chat-usage';
import { MIRA_ROOM_CONSENT_REQUIRED } from '@tuturuuu/realtime/meet';
import {
  AI_BROKER_REFUSAL_HEADER,
  type AiProviderFetchInit,
} from '@tuturuuu/utils/workspace-secrets/ai-provider-protocol';
import { MeetCallAccessError } from '../../call/lib/call-access';
import type { RoomChatProviderBilling } from '../../call/server/room-chat-billing-receipt';
import {
  callRoomService,
  type MeetCallRouteAccess,
} from '../../call/server/room-service';

import { providerDispatchUncertain } from './meet-ai-provider-failure';

const consentRequired = () =>
  new MeetCallAccessError(
    409,
    MIRA_ROOM_CONSENT_REQUIRED,
    'MIRA_ROOM_CONSENT_REQUIRED'
  );

/** Usage metadata from a non-streaming Gemini response; empty when unknown. */
async function observeStep(response: Response): Promise<MeetGenerationStep> {
  try {
    const body = (await response.clone().json()) as {
      usageMetadata?: unknown;
      candidates?: Array<{ groundingMetadata?: unknown }>;
    };
    return {
      providerMetadata: {
        google: {
          usageMetadata: body.usageMetadata,
          groundingMetadata: body.candidates?.[0]?.groundingMetadata,
        },
      },
    };
  } catch {
    return {};
  }
}

/**
 * Provider fetch for room Mira generation. Every outbound provider request
 * (each model step and the model-backed web search) is bracketed by a room
 * dispatch lease: the room admits it only while the all-participant fence
 * and every source revision are current, serialized with consent changes,
 * and the release reports whether consent stayed unchanged until the
 * response arrived. A change during the lease discards that response and
 * refuses every later request. The provider key and destination stay in
 * this Worker; the room only records admission.
 *
 * With a `check` action, the room is asked again right before transport,
 * after any billing step, and a withdrawal recorded by then stops the send.
 * What remains is the time from that answer to the request leaving this
 * Worker, for the one request a run may have in flight.
 *
 * The lease lifetime the room returns bounds each request: nothing is sent
 * once the caller's signal is aborted or the lease has expired, transport
 * aborts at the deadline, and usage observation stops there too, after which
 * the request is refused as expired and later requests are refused.
 *
 * `observed()` measures usage from every response received, including a
 * discarded one; a request interrupted after it was sent counts as unpriced.
 * Incurred cost is therefore settled, never dropped as zero.
 */
const leaseExpired = () =>
  new MeetCallAccessError(
    503,
    'Room Mira request expired',
    'MIRA_ROOM_LEASE_EXPIRED'
  );

/** Resolves to undefined when `ms` elapses first. */
async function within<T>(work: Promise<T>, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), Math.max(0, ms));
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Room actions that admit and release one lease. Room chat leases name the
 * chat message; an assessment analysis names its reserved run and is called
 * with the co-host token when the caller is not the host.
 */
export type RoomMiraDispatchFence = {
  dispatch: string;
  /**
   * Asked immediately before transport for a held lease; a withdrawal that
   * reached the room after admission stops the send.
   */
  check?: string;
  release: string;
  key: 'messageId' | 'requestId';
  options?: Parameters<typeof callRoomService>[2];
};

const ROOM_CHAT_FENCE: RoomMiraDispatchFence = {
  dispatch: 'mira.room.dispatch',
  release: 'mira.room.release',
  key: 'messageId',
};

export function roomMiraProviderFetch(
  access: MeetCallRouteAccess,
  messageId: string,
  model: MeetChatModel,
  brokerFetch?: typeof fetch,
  billing?: RoomChatProviderBilling,
  fence: RoomMiraDispatchFence = ROOM_CHAT_FENCE,
  brokered = false
) {
  const upstream = brokerFetch ?? fetch;
  const lease = (action: string, leaseId: string) =>
    callRoomService<{ current?: boolean; expiresInMs?: unknown }>(
      access,
      { action, [fence.key]: messageId, leaseId },
      fence.options
    );
  const dispatch = new AbortController();
  let refused: MeetCallAccessError | undefined;
  const steps: MeetGenerationStep[] = [];
  const guarded = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (refused) throw refused;
    dispatch.signal.throwIfAborted();
    const leaseId = crypto.randomUUID();
    const release = () =>
      lease(fence.release, leaseId).catch(() => ({ current: false }));
    const expire = async () => {
      await release();
      refused = leaseExpired();
      throw refused;
    };
    // Measured before admission, so this deadline never outlasts the room's.
    const requestedAt = Date.now();
    let lifetime: unknown;
    try {
      lifetime = (await lease(fence.dispatch, leaseId)).expiresInMs;
    } catch {
      refused = consentRequired();
      throw refused;
    }
    if (typeof lifetime !== 'number' || !(lifetime > 0)) return expire();
    const deadline = requestedAt + lifetime;
    const remaining = () => deadline - Date.now();
    // The caller's cancellation: init.signal when supplied, otherwise the
    // Request input's own signal, so a cancelled Request never reaches transport.
    const callerSignal =
      init?.signal ?? (input instanceof Request ? input.signal : undefined);
    if (dispatch.signal.aborted || callerSignal?.aborted) {
      await release();
      dispatch.signal.throwIfAborted();
      throw callerSignal?.reason ?? new Error('Provider request aborted');
    }
    if (billing) {
      try {
        const recorded = await within(
          billing.beforeDispatch().then(() => true),
          remaining()
        );
        if (!recorded) return expire();
      } catch (error) {
        await release();
        throw error;
      }
    }
    // Remaining lease time, computed once right before the timeout exists.
    const budgetMs = Math.floor(remaining());
    if (!Number.isSafeInteger(budgetMs) || budgetMs <= 0) return expire();
    let timeout: AbortSignal;
    let signal: AbortSignal;
    try {
      timeout = AbortSignal.timeout(budgetMs);
      signal = callerSignal
        ? AbortSignal.any([callerSignal, timeout])
        : timeout;
    } catch (error) {
      await release();
      throw error;
    }
    const { check } = fence;
    const checkRoom = check
      ? async () => {
          if (signal.aborted || dispatch.signal.aborted || remaining() <= 0)
            return false;
          const checked = await within(
            lease(check, leaseId).catch(() => ({ current: false })),
            remaining()
          );
          return (
            checked?.current === true &&
            !signal.aborted &&
            !dispatch.signal.aborted &&
            remaining() > 0
          );
        }
      : undefined;
    const refuse = async () => {
      refused = consentRequired();
      await release();
      throw refused;
    };
    const options: AiProviderFetchInit = {
      ...init,
      signal,
      ...(brokered && checkRoom
        ? { providerSendFence: { deadline, check: checkRoom } }
        : {}),
    };
    const current = brokered || !checkRoom || (await checkRoom());
    if (remaining() <= 0 || timeout.aborted) return expire();
    if (signal.aborted || dispatch.signal.aborted) {
      await release();
      dispatch.signal.throwIfAborted();
      signal.throwIfAborted();
    }
    if (!current) return refuse();
    let response: Response;
    try {
      // RA-IRI328-SEND-WINDOW also covers direct transport. The send follows
      // the final check without another await or I/O.
      response = await upstream(input, options);
    } catch (error) {
      // No answer, but the provider may have billed it: unpriced, not zero.
      steps.push({});
      dispatch.abort();
      if (timeout.aborted) return expire();
      await release();
      throw error;
    }
    if (
      brokered &&
      checkRoom &&
      response.headers.get(AI_BROKER_REFUSAL_HEADER) === 'fence_refused'
    )
      return refuse();
    if (providerDispatchUncertain(response, !!brokerFetch)) {
      steps.push({});
      dispatch.abort();
    } else if (response.ok) {
      // Successful responses are measured within the lease.
      const step = await within(observeStep(response), remaining());
      steps.push(step ?? {});
      if (!step) return expire();
      if (billing) {
        try {
          const recorded = await within(
            billing
              .observe(measureMeetGeneration(steps, model))
              .then(() => true),
            remaining()
          );
          if (!recorded) return expire();
        } catch (error) {
          await release();
          throw error;
        }
      }
    } else if (billing) {
      steps.push({});
    }
    if (remaining() <= 0) return expire();
    if ((await release()).current !== true) {
      refused = consentRequired();
      throw refused;
    }
    return response;
  }) as typeof fetch;
  return {
    fetch: guarded,
    withdrawn: () => refused,
    signal: dispatch.signal,
    dispatchUncertain: () => dispatch.signal.aborted,
    sent: () => steps.length > 0,
    observed: () => (steps.length ? measureMeetGeneration(steps, model) : null),
  };
}
