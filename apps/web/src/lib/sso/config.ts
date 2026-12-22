import 'server-only';

import { createHash } from 'node:crypto';
import { endpointSchema, SsoError } from '@tuturuuu/sso';
import { z } from 'zod';
import { parseTrustedCertificates } from './trusted-certificates';

export const enabled = () => process.env.SSO_SAML_ENABLED === 'true';
export const hash = (value: string) =>
  createHash('sha256').update(value).digest('hex');
const envSchema = z.object({
  origin: endpointSchema.refine((s) => `${new URL(s).origin}/` === s),
  transactionSecret: z
    .string()
    .min(43)
    .max(128)
    .regex(/^[A-Za-z0-9_-]+$/),
});
/**
 * What admission, consent and metadata need. The client, its request-signature
 * policy and its active key come from the database; the certificates each
 * client may use come from here, never from the database.
 */
export function configuration() {
  if (!enabled()) throw new SsoError({ code: 'disabled' });
  const parsed = envSchema.safeParse({
    origin: process.env.SSO_SAML_ORIGIN,
    transactionSecret: process.env.SSO_SAML_TRANSACTION_SECRET,
  });
  const trustedCertificates = parseTrustedCertificates(
    process.env.SSO_SAML_TRUSTED_CERTIFICATES
  );
  if (!parsed.success || !trustedCertificates)
    throw new SsoError({ code: 'unavailable' });
  return { ...parsed.data, trustedCertificates };
}
export type SsoConfiguration = ReturnType<typeof configuration>;

export const privateHeaders = {
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy':
    "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
};
