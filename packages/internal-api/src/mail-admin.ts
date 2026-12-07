import { z } from 'zod';
import { getInternalApiClient, type InternalApiClientOptions } from './client';
import { jsonHeaders } from './mail-paths';

// Mirrors the mail_mailboxes_normalized_address local-part character class.
const localPart = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/i;

export const managedMailAdminAddress = z
  .string()
  .max(254)
  .refine((value) => {
    const [local, domain, extra] = value.split('@');
    return (
      extra === undefined &&
      domain?.toLowerCase() === 'tuturuuu.com' &&
      local !== undefined &&
      local.length <= 64 &&
      localPart.test(local) &&
      !/\s/u.test(value)
    );
  })
  .transform((value) => value.toLowerCase());

const member = z
  .union([z.guid(), z.email().max(254)])
  .transform((value) => value.toLowerCase());

export const mailAdminRequest = z.discriminatedUnion('operation', [
  z.strictObject({
    operation: z.literal('inspect'),
    address: managedMailAdminAddress,
  }),
  z.strictObject({
    operation: z.literal('grant'),
    address: managedMailAdminAddress,
    member,
    apply: z.boolean().default(false),
    ensureOwner: z.boolean().default(false),
  }),
]);

export type MailAdminRequest = z.output<typeof mailAdminRequest>;

const role = z.enum(['owner', 'admin', 'sender', 'viewer']);
const provider = z.enum(['ses', 'cloudflare']);
const domainStatus = z.enum([
  'pending',
  'verifying',
  'active',
  'disabled',
  'quarantined',
]);

export const mailAdminInspection = z.object({
  address: managedMailAdminAddress,
  domainStatus,
  employeeRoute: z.enum(['unmanaged', 'active', 'unavailable']),
  deliveryModes: z.array(
    z.object({
      domain: z.string(),
      inboundProvider: provider,
      mode: z.enum(['disabled', 'exact_only', 'exact_and_catch_all']),
    })
  ),
  mailbox: z
    .object({
      id: z.guid(),
      status: z.enum(['active', 'disabled', 'quarantined', 'archived']),
      type: z.enum(['personal', 'shared']),
      ownerIds: z.array(z.guid()),
      members: z.array(z.object({ userId: z.guid(), role })),
    })
    .nullable(),
  recentRouting: z
    .array(
      z.discriminatedUnion('stage', [
        z.object({
          stage: z.literal('delivery'),
          provider,
          outcome: z.enum(['exact', 'catch_all']),
          at: z.iso.datetime({ offset: true }),
        }),
        z.object({
          stage: z.literal('job'),
          provider,
          outcome: z.enum([
            'pending',
            'processing',
            'imported',
            'quarantined',
            'failed',
          ]),
          at: z.iso.datetime({ offset: true }),
        }),
      ])
    )
    .max(20),
});

export const mailAdminGrant = z.object({
  address: managedMailAdminAddress,
  mailboxId: z.guid().nullable(),
  memberId: z.guid(),
  dryRun: z.boolean(),
  role,
  outcome: z.enum([
    'already_member',
    'would_grant',
    'granted',
    'would_provision',
    'provisioned',
  ]),
});

async function mailAdminOperation(
  operation: MailAdminRequest,
  options?: InternalApiClientOptions
) {
  return getInternalApiClient(options).json<unknown>('/api/v1/admin/mail', {
    method: 'POST',
    headers: jsonHeaders(),
    body: JSON.stringify(operation),
    redirect: 'error',
    cache: 'no-store',
  });
}

export async function inspectManagedMailbox(
  address: string,
  options?: InternalApiClientOptions
) {
  const operation = mailAdminRequest.parse({ address, operation: 'inspect' });
  return mailAdminInspection.parse(
    await mailAdminOperation(operation, options)
  );
}

export async function grantManagedMailboxMember(
  input: {
    address: string;
    member: string;
    apply?: boolean;
    ensureOwner?: boolean;
  },
  options?: InternalApiClientOptions
) {
  const operation = mailAdminRequest.parse({ ...input, operation: 'grant' });
  return mailAdminGrant.parse(await mailAdminOperation(operation, options));
}

export const mailRedeliverRequest = z
  .strictObject({
    address: managedMailAdminAddress,
    apply: z.boolean().default(false),
    expected: z.number().int().min(0).max(100).optional(),
    limit: z.number().int().min(1).max(100).default(50),
  })
  // Apply names the count the dry run reported; nothing else may write.
  .refine((value) => !value.apply || value.expected !== undefined, {
    path: ['expected'],
  });

export type MailRedeliverRequest = z.output<typeof mailRedeliverRequest>;

const count = z.number().int().nonnegative();
const skipReason = z.enum([
  'attachments_missing',
  'message_id_conflict',
  'quarantined',
  'raw_mismatch',
  'raw_missing',
  'resolver_mismatch',
  'unsupported_provider',
]);
export type MailRedeliverSkipReason = z.output<typeof skipReason>;

// Strict on purpose: a report carries counts and shapes only, so any added
// message field fails to parse instead of reaching an operator's terminal.
export const mailRedeliverReport = z.strictObject({
  operationId: z.guid(),
  dryRun: z.boolean(),
  targetMailboxId: z.guid(),
  matched: count,
  alreadyRecorded: count,
  scanned: count,
  actionable: count,
  wouldRedeliver: count,
  alreadyPresent: count,
  skipped: z.partialRecord(skipReason, count),
  shapes: z.strictObject({
    providers: z.record(z.string(), count),
    sourceMailboxes: count,
    withAttachments: count,
    firstReceivedOn: z.iso.date().nullable(),
    lastReceivedOn: z.iso.date().nullable(),
  }),
  applied: z
    .strictObject({
      redelivered: count,
      alreadyPresent: count,
      archivedViews: count,
      failed: z.record(z.string(), count),
    })
    .nullable(),
});

export type MailRedeliverReport = z.output<typeof mailRedeliverReport>;

/**
 * Served by the Mail app, which owns inbound routing and stored MIME. Callers
 * pass options whose base URL is the Mail origin.
 */
export async function redeliverCatchAllMail(
  input: z.input<typeof mailRedeliverRequest>,
  options: InternalApiClientOptions
) {
  const body = mailRedeliverRequest.parse(input);
  return mailRedeliverReport.parse(
    await getInternalApiClient(options).json<unknown>(
      '/api/v1/mail/admin/redeliver',
      {
        method: 'POST',
        headers: jsonHeaders(),
        body: JSON.stringify(body),
        redirect: 'error',
        cache: 'no-store',
      }
    )
  );
}
