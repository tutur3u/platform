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
