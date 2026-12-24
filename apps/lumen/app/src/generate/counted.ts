import { LumenError } from '../errors';
import { replyTokens } from '../llm/reply-room';
import type { ReplyFormat } from './types';

/** What one request cost, for whoever counts it. Null when that is not known: then `about` is what a limit counts, if anything can be said. */
export type Charged = (costUsd: number | null, about: number | null) => void;
/** Ends a hold with what the request cost. Null when that cannot be known: then all that was held stays counted. */
export type Settle = (cost: number | null) => void;
/** Counts a request with what it can cost at most, right before it leaves. It throws when a limit has no room for that, and then nothing is sent. */
export type Hold = (most: number | null) => Settle;
/** How a background request is counted: before it is sent, and with its cost, also when it failed. */
export interface Counted { charged?: Charged; hold?: Hold; /** It found no connection, so what was counted is taken back. */ unsent?: () => void }

const REFUSED = new Set(['provider_auth', 'provider_rate_limited', 'provider_model_not_found', 'provider_rejected']);
/** What a request without known usage comes to. A service that refused it does not charge for it. After any other failure it may. */
export const unknownCost = (errorCode?: string) => errorCode && REFUSED.has(errorCode) ? 0 : null;

/** Whether the service turned the request down with an error answer, so that no reply ever began. */
export const turnedDown = (error: unknown) => error instanceof LumenError && /^HTTP [45]\d\d$/.test(error.detail ?? '');

/** Adds the count to the last check before each try leaves. The first try counts the request, whatever becomes of it. */
export function holding(still: () => void, { hold, charged, unsent }: Counted, most: () => number | null) {
  let open: Settle | undefined;
  return {
    still: () => { still(); if (hold) open ??= hold(most()); },
    /** No connection was made, so nothing left and nothing can be charged. */
    unsent: () => {
      open?.(0);
      open = undefined;
      unsent?.();
    },
    settle: (cost: number | null, about: number | null, errorCode?: string) => {
      // Refused by the last check, or without a connection, so nothing left.
      if (hold && !open) return;
      open?.(about ?? unknownCost(errorCode));
      charged?.(cost, about);
    },
    /** Whatever came of it, nothing more will be known. */
    end: () => open?.(null),
  };
}

/** The most a request can use: no text has more tokens than bytes, and no reply is longer than its room. */
export const mostTokens = (model: string, { system, prompt, format, moreRoom }: { system: string; prompt: string; format?: ReplyFormat; moreRoom?: boolean }) => ({
  inputTokens: Buffer.byteLength(system + prompt + (format ? JSON.stringify(format) : '')) + 1_000,
  outputTokens: replyTokens(model, undefined, moreRoom),
});
