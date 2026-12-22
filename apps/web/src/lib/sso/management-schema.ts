import type { SsoClientDetail, SsoOverview } from '@tuturuuu/internal-api/sso';
import {
  certificateSchema,
  identitySchema,
  spProfileSchema,
} from '@tuturuuu/sso';
import { kidSchema } from '@tuturuuu/sso/signer-client';
import { z } from 'zod';

const revision = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
export const clientInput = z
  .object({
    displayName: z.string().trim().min(1).max(160),
    domains: z
      .array(
        z
          .string()
          .max(253)
          .regex(/^[a-z0-9]+([.-][a-z0-9]+)*\.[a-z]+$/)
      )
      .min(1)
      .max(32),
    ...spProfileSchema.unwrap().shape,
  })
  .strict();
export const clientCreate = clientInput.transform((input) => ({
  ...input,
  expectedRevision: 0,
  enabled: false,
  confirmEnable: false,
}));
export const clientUpdate = clientInput.extend({
  expectedRevision: revision.positive(),
  enabled: z.boolean(),
  confirmEnable: z.boolean().optional(),
});
export const activationInput = z
  .object({
    expectedRevision: revision.positive(),
    enabled: z.boolean(),
    confirmEnable: z.boolean().optional(),
  })
  .strict();
const assignment = { userId: z.uuid(), expectedRevision: revision };
export const assignmentInput = z.discriminatedUnion('active', [
  // Naming a person approves this address, so it is the one on screen.
  z
    .object({
      ...assignment,
      active: z.literal(true),
      email: identitySchema.shape.email,
    })
    .strict(),
  z.object({ ...assignment, active: z.literal(false) }).strict(),
]);
export const keyRegistration = z
  .object({
    kid: kidSchema,
    // A public certificate only: `certificateSchema` accepts nothing else.
    certificate: certificateSchema,
  })
  .strict();
export const keyChange = z
  .object({
    kid: kidSchema,
    expectedRevision: revision.positive(),
    action: z.enum(['promote', 'revoke']),
  })
  .strict();
export const emailApproval = z
  .object({
    userId: z.uuid(),
    expectedRevision: revision,
    email: identitySchema.shape.email,
  })
  .strict();
export const overviewSchema = z.object({
  clients: z.array(
    z.object({
      id: z.uuid(),
      displayName: z.string(),
      enabled: z.boolean(),
      revision: revision.positive(),
      domains: z.array(z.string()),
      entityId: z.string(),
      acsUrl: z.string(),
      nameIdFormat: spProfileSchema.unwrap().shape.nameIdFormat,
      requestSigningMode: z.enum(['unsigned', 'required']).nullable(),
      spCertificate: z.string().nullable(),
    })
  ),
}) satisfies z.ZodType<Omit<SsoOverview, 'globalEnabled'>>;
export const detailSchema = z.object({
  members: z.array(
    z.object({
      userId: z.uuid(),
      displayName: z.string().nullable(),
      email: z.string().nullable().default(null),
      active: z.boolean(),
      revision,
    })
  ),
  keys: z.array(
    z.object({
      kid: z.string(),
      status: z.enum(['pending', 'active', 'retiring', 'revoked']),
      // 0 until the database reports revisions; a change then conflicts.
      revision: revision.default(0),
      publicCertificate: certificateSchema,
      notBefore: z.string(),
      notAfter: z.string(),
      createdAt: z.string(),
      activatedAt: z.string().nullable(),
      retiredAt: z.string().nullable(),
      revokedAt: z.string().nullable(),
    })
  ),
  audit: z.array(
    z.object({
      id: z.uuid(),
      eventType: z.string(),
      revision,
      createdAt: z.string(),
    })
  ),
  emailReviews: z
    .array(
      z.object({
        userId: z.uuid(),
        approvedEmail: z.string().nullable(),
        currentEmail: z.string().nullable(),
        revision,
        approvable: z.boolean(),
      })
    )
    .default([]),
}) satisfies z.ZodType<Omit<SsoClientDetail, 'setup'>>;
