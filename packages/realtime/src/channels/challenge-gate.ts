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
 *   A ticket for the probe wakes the rest; another challenge starts a new
 *   window. Any other failure proves nothing: the probe keeps retrying on its
 *   own bounded policy, and if it gives up a new window starts. So a tab
 *   nobody verifies (a board with no dialog open, or a recovery that was
 *   interrupted) costs at most one refused join per window.
 */
export interface ChallengeParkedChannel {
  resumeAfterChallenge(): void;
}

/** How long a refusal parks new joins, counted from the first refusal. */
export const CHALLENGE_PARK_MS = 10 * 60_000;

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
 * auth refusal stopped it): park the rest for another window.
 */
export function abandonChallengeProbe(channel: ChallengeParkedChannel) {
  if (channel !== probe) return;
  probe = null;
  if (parked.size > 0) openWindow();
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

/** Test helper: drop all gate state. */
export function resetRealtimeChallengeGate() {
  if (windowTimer) clearTimeout(windowTimer);
  windowTimer = null;
  parked.clear();
  refusedAt = null;
  probe = null;
}
