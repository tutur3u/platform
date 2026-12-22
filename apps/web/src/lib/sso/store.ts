import { X509Certificate } from 'node:crypto';
import {
  certificateSchema,
  idpConfigSchema,
  SsoError,
  spProfileSchema,
} from '@tuturuuu/sso';
import { createAdminClient } from '@tuturuuu/supabase/next/server';
import { z } from 'zod';
import type { SsoConfiguration } from './config';
import { trustedFingerprint } from './trusted-certificates';

const snapshotSchema = z.object({
  client: z.object({
    id: z.uuid(),
    ws_id: z.uuid(),
    display_name: z.string().min(1).max(160),
    enabled: z.literal(true),
    policy_revision: z.number().int().positive(),
    approved_email_domains: z.array(z.string()).min(1),
  }),
  saml: z.object({
    entity_id: z.string(),
    acs_urls: z.array(z.string()).length(1),
    name_id_format: spProfileSchema.unwrap().shape.nameIdFormat,
    // A client without an explicit request-signature policy cannot sign in.
    request_signing_mode: z.enum(['unsigned', 'required']),
    sp_certificate: z.string().nullable().optional(),
  }),
  key: z.object({
    id: z.uuid(),
    kid: z.string(),
    revision: z.number().int().positive(),
    public_certificate: certificateSchema,
    status: z.literal('active'),
  }),
  member: z.boolean(),
  assigned: z.boolean(),
  // Absent from a database without the approved-address check; that database
  // cannot vouch for an address, so nobody is approved.
  email_approved: z.boolean().default(false),
});
export function boundedFetch(
  input: Parameters<typeof fetch>[0],
  init?: Parameters<typeof fetch>[1]
) {
  const timeout = AbortSignal.timeout(4000);
  return fetch(input, {
    ...init,
    signal: init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout,
  });
}
export const adminClient = () =>
  createAdminClient({ noCookie: true, fetch: boundedFetch });
export type SsoAdmin = Awaited<ReturnType<typeof adminClient>>;
export async function snapshot(
  admin: SsoAdmin,
  config: Pick<SsoConfiguration, 'origin' | 'trustedCertificates'>,
  clientId: string,
  actorId?: string
) {
  const result = await admin.rpc('sso_issuance_snapshot', {
    p_client_id: clientId,
    ...(actorId ? { p_actor_id: actorId } : {}),
  });
  if (result.error) throw new SsoError({ code: 'unavailable' });
  if (!result.data) throw new SsoError({ code: 'forbidden' });
  const row = snapshotSchema.parse(result.data);
  if (row.client.id !== clientId) throw new SsoError({ code: 'forbidden' });
  // The database names the active key; only the deployment can vouch for it.
  if (
    !trustedFingerprint(
      config.trustedCertificates,
      clientId,
      row.key.public_certificate
    )
  ) {
    console.error('[sso] active certificate is not listed', row.key.kid);
    throw new SsoError({ code: 'forbidden' });
  }
  const base = `${config.origin}api/v1/sso/saml/${clientId}`;
  return {
    name: row.client.display_name,
    policy: {
      clientId: row.client.id,
      workspaceId: row.client.ws_id,
      revision: row.client.policy_revision,
      domains: row.client.approved_email_domains,
      member: row.member,
      assigned: row.assigned,
      emailApproved: row.email_approved,
      keyId: row.key.id,
      keyRevision: row.key.revision,
      kid: row.key.kid,
    },
    profile: spProfileSchema.parse({
      entityId: row.saml.entity_id,
      acsUrl: row.saml.acs_urls[0],
      nameIdFormat: row.saml.name_id_format,
      requestSigning:
        row.saml.request_signing_mode === 'required'
          ? { mode: 'required', certificate: row.saml.sp_certificate }
          : { mode: row.saml.request_signing_mode },
    }),
    idp: idpConfigSchema.parse({
      entityId: `${base}/metadata`,
      ssoUrl: `${base}/sso`,
      signingCertificate: row.key.public_certificate,
    }),
  };
}
const metadataCertificatesSchema = z
  .array(
    z.object({
      kid: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
      status: z.enum(['active', 'pending', 'retiring']),
      revision: z.number().int().positive(),
      // Checked per key, so one unusable row cannot stop the others.
      public_certificate: z.string(),
    })
  )
  .min(1);
/**
 * Rollover certificates published beside the active signing certificate.
 * The projection must lead with the same active key the snapshot signs with;
 * anything else fails closed. Of the rest, only certificates on the
 * deployment's list are published. An unlisted, repeated or out-of-date one is
 * left out and logged by key ID: registering it must neither make a service
 * provider trust it nor stop the metadata.
 */
export async function rolloverCertificates(
  admin: SsoAdmin,
  config: Pick<SsoConfiguration, 'trustedCertificates'>,
  clientId: string,
  active: { kid: string; certificate: string; revision: number }
) {
  const result = await admin.rpc('sso_metadata_certificates', {
    p_client_id: clientId,
  });
  if (result.error) throw new SsoError({ code: 'unavailable' });
  const parsed = metadataCertificatesSchema.safeParse(result.data);
  if (!parsed.success) throw new SsoError({ code: 'unavailable' });
  const [first, ...rest] = parsed.data;
  const trusted = (certificate: string) =>
    trustedFingerprint(config.trustedCertificates, clientId, certificate);
  const signing = trusted(active.certificate);
  if (
    !signing ||
    first?.status !== 'active' ||
    first.kid !== active.kid ||
    first.revision !== active.revision ||
    first.public_certificate !== active.certificate ||
    rest.some((key) => key.status === 'active')
  )
    throw new SsoError({ code: 'forbidden' });
  const published = new Set([signing]);
  return rest
    .filter((key) => {
      const fingerprint = trusted(key.public_certificate);
      if (
        fingerprint &&
        !published.has(fingerprint) &&
        isCurrent(key.public_certificate)
      ) {
        published.add(fingerprint);
        return true;
      }
      console.warn('[sso] certificate left out of metadata', key.kid);
      return false;
    })
    .map((key) => key.public_certificate);
}
function isCurrent(certificate: string) {
  const { validFrom, validTo } = new X509Certificate(certificate);
  const now = Date.now();
  return Date.parse(validFrom) <= now && now < Date.parse(validTo);
}
export function requireRpc(result: { error: unknown }) {
  if (result.error) throw new SsoError({ code: 'unavailable' });
}
