import type { ParsedEmail } from '../inbound/types';
import { safeErrorFields } from '../log-safety';
import { isMissingSchemaError } from '../schema-compat';
import { decideSpam, type SpamDecision } from './policy';
import {
  isKnownCorrespondent,
  loadSenderSpamRule,
  wasAddressedTo,
} from './store';
import {
  addressDomain,
  isInternalMailDomain,
  type SpamAuthSummary,
} from './types';

type AnyRecord = Record<string, any>;

/**
 * Resolves the policy signals for one inbound message, cheapest first, and
 * returns the decision. A failed lookup yields an Inbox decision, never a
 * failed delivery.
 */
export async function evaluateInboundSpam({
  admin,
  mailbox,
  parsed,
  repliedMessageIds,
  senderAuth,
}: {
  admin: AnyRecord;
  mailbox: AnyRecord;
  parsed: ParsedEmail;
  /** Messages this mailbox sent that the inbound message references. */
  repliedMessageIds: readonly string[];
  senderAuth: SpamAuthSummary | null | undefined;
}): Promise<SpamDecision> {
  const sender = parsed.from?.address ?? null;
  const managedDomains = [addressDomain(mailbox.address)].filter(Boolean);
  const senderAligned = senderAuth?.fromAligned === true;
  const internalSender =
    senderAligned &&
    isInternalMailDomain(addressDomain(sender), managedDomains);
  try {
    const senderRule = internalSender
      ? null
      : await loadSenderSpamRule(admin, mailbox.id, sender);
    // A relationship only helps a sender whose From domain is authenticated.
    const checkRelationship = senderAligned && !internalSender && !senderRule;
    const threadReply =
      checkRelationship &&
      (await wasAddressedTo(admin, repliedMessageIds, sender));
    const knownCorrespondent =
      checkRelationship &&
      !threadReply &&
      (await isKnownCorrespondent(admin, mailbox.id, sender));
    return decideSpam({
      internalSender,
      knownCorrespondent,
      senderAligned,
      senderRule,
      threadReply,
    });
  } catch (error) {
    if (!isMissingSchemaError(error)) {
      console.warn('[mail] spam evaluation failed; delivering to inbox', {
        error: safeErrorFields(error),
      });
    }
    return decideSpam({
      internalSender: false,
      knownCorrespondent: false,
      senderAligned,
      senderRule: null,
      threadReply: false,
    });
  }
}
