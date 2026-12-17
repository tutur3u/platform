/**
 * Inbound spam policy. Pure: the caller resolves every signal and this module
 * decides from the mailbox's own rules and correspondence. `shadow` records the
 * decision without changing delivery; `enforce` diverts `spam` to Spam.
 */
export type SpamFilterMode = 'enforce' | 'shadow';
export type SpamOutcome = 'inbox' | 'spam';
export type SpamRule =
  | 'internal_sender'
  | 'known_correspondent'
  /** No rule matched; the name is the stored value for an unscored message. */
  | 'model_unavailable'
  | 'not_spam_rule'
  | 'spam_rule'
  | 'thread_reply';
export type SenderSpamVerdict = 'not_spam' | 'spam';

export const SPAM_FILTER_MODE: SpamFilterMode = 'shadow';
export const SPAM_POLICY_VERSION = 'rules-shadow-2026-12-17';

export type SpamDecisionInput = {
  internalSender: boolean;
  knownCorrespondent: boolean;
  mode?: SpamFilterMode;
  /** The From domain was authenticated, so the sender is who it claims. */
  senderAligned: boolean;
  senderRule: SenderSpamVerdict | null;
  threadReply: boolean;
};

export type SpamDecision = {
  applied: boolean;
  mode: SpamFilterMode;
  outcome: SpamOutcome;
  policyVersion: string;
  rule: SpamRule;
  senderAligned: boolean;
};

export function decideSpam(input: SpamDecisionInput): SpamDecision {
  const mode = input.mode ?? SPAM_FILTER_MODE;
  const decide = (rule: SpamRule, outcome: SpamOutcome): SpamDecision => ({
    applied: mode === 'enforce',
    mode,
    outcome,
    policyVersion: SPAM_POLICY_VERSION,
    rule,
    senderAligned: input.senderAligned,
  });

  if (input.internalSender) return decide('internal_sender', 'inbox');
  // An explicit mailbox rule outranks implicit relationship signals, so a
  // reported sender stays in Spam even after the mailbox replied to it once.
  if (input.senderRule === 'spam') return decide('spam_rule', 'spam');
  // Anyone can write a trusted address into From, so the remaining rules need
  // an authenticated sender.
  if (input.senderAligned) {
    if (input.senderRule === 'not_spam') {
      return decide('not_spam_rule', 'inbox');
    }
    if (input.threadReply) return decide('thread_reply', 'inbox');
    if (input.knownCorrespondent) {
      return decide('known_correspondent', 'inbox');
    }
  }
  return decide('model_unavailable', 'inbox');
}

/** Enforced spam skips Inbox, notifications, forwarding and auto-labels. */
export function divertsToSpam(decision: SpamDecision | null | undefined) {
  return Boolean(
    decision?.applied &&
    decision.mode === 'enforce' &&
    decision.outcome === 'spam'
  );
}
