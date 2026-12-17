import { describe, expect, it } from 'vitest';
import {
  decideSpam,
  divertsToSpam,
  SPAM_FILTER_MODE,
  SPAM_POLICY_VERSION,
  type SpamDecisionInput,
} from './policy';

function input(overrides: Partial<SpamDecisionInput> = {}): SpamDecisionInput {
  return {
    internalSender: false,
    knownCorrespondent: false,
    senderAligned: true,
    senderRule: null,
    threadReply: false,
    ...overrides,
  };
}

describe('decideSpam', () => {
  it.each([
    ['internal_sender', { internalSender: true, senderRule: 'spam' }],
    ['not_spam_rule', { senderRule: 'not_spam', threadReply: true }],
    ['thread_reply', { knownCorrespondent: true, threadReply: true }],
    ['known_correspondent', { knownCorrespondent: true }],
    ['model_unavailable', {}],
  ] as const)('keeps mail in Inbox by %s', (rule, signals) => {
    expect(decideSpam(input(signals))).toMatchObject({
      outcome: 'inbox',
      rule,
    });
  });

  it('applies a spam rule before relationship signals', () => {
    const signals = { knownCorrespondent: true, threadReply: true };
    for (const senderAligned of [true, false]) {
      expect(
        decideSpam(input({ ...signals, senderAligned, senderRule: 'spam' }))
      ).toMatchObject({ outcome: 'spam', rule: 'spam_rule', senderAligned });
    }
  });

  it.each([
    ['a not-spam rule', { senderRule: 'not_spam' }],
    ['a thread reply', { threadReply: true }],
    ['a known correspondent', { knownCorrespondent: true }],
  ] as const)('ignores %s when From is not authenticated', (_, signal) => {
    expect(
      decideSpam(input({ ...signal, senderAligned: false }))
    ).toMatchObject({ rule: 'model_unavailable', senderAligned: false });
  });
});

describe('modes', () => {
  it('ships in shadow mode, recording without applying', () => {
    expect(SPAM_FILTER_MODE).toBe('shadow');
    const decision = decideSpam(input({ senderRule: 'spam' }));
    expect(decision).toMatchObject({
      applied: false,
      mode: 'shadow',
      outcome: 'spam',
      policyVersion: SPAM_POLICY_VERSION,
    });
    expect(divertsToSpam(decision)).toBe(false);
  });

  it('diverts only enforced spam', () => {
    const enforce = (senderRule: 'not_spam' | 'spam') =>
      divertsToSpam(decideSpam(input({ mode: 'enforce', senderRule })));
    expect(enforce('spam')).toBe(true);
    expect(enforce('not_spam')).toBe(false);
  });
});
