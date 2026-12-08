import type { SupabaseClient } from '@tuturuuu/supabase';
import type { Database } from '@tuturuuu/types';
import { createAuditRecord } from './email-audit';
import type { EmailSource, SendEmailParams } from './types';

/** Creates the audit record for a send, listing the recipients it will use. */
export function createSendAuditRecord(
  supabase: SupabaseClient<Database>,
  input: {
    provider: string;
    source: EmailSource;
    params: SendEmailParams;
    to: string[];
    cc: string[];
    bcc: string[];
  }
): Promise<string | null> {
  const { params, source } = input;
  const { metadata, content } = params;
  return createAuditRecord(supabase, {
    wsId: metadata.wsId,
    userId: metadata.userId,
    provider: input.provider,
    sourceName: source.name,
    sourceEmail: source.email,
    toAddresses: input.to,
    ccAddresses: input.cc,
    bccAddresses: input.bcc,
    subject: content.subject,
    templateType: metadata.templateType,
    entityType: metadata.entityType,
    entityId: metadata.entityId,
    ipAddress: metadata.ipAddress,
    htmlContent: content.html,
    textContent: content.text,
    metadata: metadata.attachments
      ? { attachments: metadata.attachments }
      : undefined,
  });
}
