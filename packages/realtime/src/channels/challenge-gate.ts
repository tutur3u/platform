/**
 * One step-up challenge covers the whole browser session, not one topic.
 * When the abuse guard refuses a join with `ABUSE_CHALLENGE_REQUIRED`, every
 * other join without a Turnstile token gets the same refusal (and lowers the
 * session's abuse score), so channels park here instead of requesting.
 *
 * - A join carrying a solved token that is issued a ticket wakes every parked
 *   channel, whether or not its socket then opens: the ticket proves the
 *   session passed the check.
 * - The park window runs from the first refusal; later refusals inside it do
 *   not extend it. When it ends, one parked channel re-joins as a probe, and
 *   every other join without a token stays parked while the probe is out.
 *   A valid ticket for the probe wakes the rest; another challenge starts a
 *   new window. Any other failure proves nothing: the probe retries on its
 *   own budget (`CHALLENGE_PROBE_MAX_ATTEMPTS`, whatever the channel's own
 *   reconnect policy). A probe that stops without a verdict (its budget runs
 *   out, or an auth refusal stops it) ends the gate: it and every parked
 *   channel stop for good with `challenge_unresolved`, which the UI shows as
 *   "Sync stopped" with Reload. So a tab nobody verifies (a board with no
 *   dialog open, or a recovery that was interrupted) costs at most one
 *   refused join per window, and an inconclusive probe never holds peers.
 */
export interface ChallengeParkedChannel {
  resumeAfterChallenge(): void;
  /** The probe ended without a verdict: stop until the page reloads. */
  stopAfterUnresolvedChallenge(): void;
}

/** How long a refusal parks new joins, counted from the first refusal. */
export const CHALLENGE_PARK_MS = 10 * 60_000;
/**
 * Backoff retries the window-end probe gets after an inconclusive failure
 * (about 90 s at the channel's 500 ms doubling to 30 s), independent of the
 * channel's own reconnect policy.
 */
export const CHALLENGE_PROBE_MAX_ATTEMPTS = 8;

const parked = new Set<ChallengeParkedChannel>();
let refusedAt: number | null = null;
let windowTimer: ReturnType<typeof setTimeout> | null = null;
let probe: ChallengeParkedChannel | null = null;

/**
 * True while a join without a token must park: the park window is open, or
 * another channel is out as the probe.
 */
export function isChallengePending(channel?: ChallengeParkedChannel) {
  return refusedAt !== null || (probe !== null && probe !== channel);
}

/** Records a refusal and parks the channel until the challenge is settled. */
export function parkForChallenge(channel: ChallengeParkedChannel) {
  parked.add(channel);
  if (channel === probe) probe = null;
  if (isChallengePending()) return;
  openWindow();
}

function openWindow() {
  refusedAt = Date.now();
  if (windowTimer) clearTimeout(windowTimer);
  windowTimer = setTimeout(endWindow, CHALLENGE_PARK_MS);
}

function endWindow() {
  windowTimer = null;
  refusedAt = null;
  startProbe();
}

function startProbe() {
  if (probe || isChallengePending()) return;
  const [next] = parked;
  if (!next) return;
  parked.delete(next);
  probe = next;
  next.resumeAfterChallenge();
}

/** True while this channel is out as the window-end probe. */
export function isChallengeProbe(channel: ChallengeParkedChannel) {
  return probe === channel;
}

/** A parked channel re-joins (it stays the probe if it is one). */
export function unparkForChallenge(channel: ChallengeParkedChannel) {
  parked.delete(channel);
}

/** Forgets an unsubscribed channel; a probe that leaves hands over. */
export function releaseFromChallenge(channel: ChallengeParkedChannel) {
  parked.delete(channel);
  if (channel !== probe) return;
  probe = null;
  startProbe();
}

/**
 * The probe stopped retrying without a verdict (its budget ran out, or an
 * auth refusal stopped it): the gate ends, and every parked channel stops
 * for good instead of waiting on another window.
 */
export function abandonChallengeProbe(channel: ChallengeParkedChannel) {
  if (channel !== probe) return;
  probe = null;
  const waiting = [...parked];
  resetRealtimeChallengeGate();
  for (const peer of waiting) peer.stopAfterUnresolvedChallenge();
}

/**
 * A join was issued a ticket. With a solved token, or as the window-end
 * probe, it settles the challenge for every parked channel.
 */
export function settleChallengeJoin(
  channel: ChallengeParkedChannel,
  solvedToken: boolean
) {
  if (solvedToken || channel === probe) passChallenge();
}

function passChallenge() {
  if (windowTimer) clearTimeout(windowTimer);
  windowTimer = null;
  refusedAt = null;
  probe = null;
  const waiting = [...parked];
  parked.clear();
  for (const channel of waiting) channel.resumeAfterChallenge();
}

/** Drops all gate state (the probe hand-off and tests). */
export function resetRealtimeChallengeGate() {
  if (windowTimer) clearTimeout(windowTimer);
  windowTimer = null;
  parked.clear();
  refusedAt = null;
  probe = null;
}
