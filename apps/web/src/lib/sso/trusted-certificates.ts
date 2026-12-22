import { createHash, X509Certificate } from 'node:crypto';
import { certificateSchema } from '@tuturuuu/sso';
import { z } from 'zod';

/**
 * `SSO_SAML_TRUSTED_CERTIFICATES`: which signing certificates each client may
 * publish and sign with, as JSON `{ "<client ID>": ["<fingerprint>", ...] }`.
 * A fingerprint is the lowercase hex SHA-256 of the DER certificate.
 *
 * The list belongs to the deployment. A service provider trusts whatever
 * certificate the metadata carries, so a certificate from the database alone
 * would let a workspace manager, or a holder of the service role key, sign as
 * anyone without the signer. The values are public.
 *
 * At most three per client: the signing certificate and two for rollover.
 */
const listSchema = z
  .record(
    z.uuid(),
    z
      .array(z.string().regex(/^[0-9a-f]{64}$/))
      .min(1)
      .max(3)
  )
  .refine((list) => {
    const size = Object.keys(list).length;
    return size >= 1 && size <= 8;
  });
export type TrustedCertificates = z.infer<typeof listSchema>;

/** The list, or null when it is missing, empty or malformed. */
export function parseTrustedCertificates(
  raw: string | undefined
): TrustedCertificates | null {
  try {
    const parsed = listSchema.safeParse(JSON.parse(raw ?? ''));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export const isListedClient = (
  list: TrustedCertificates | null,
  clientId: string
) => list !== null && Object.hasOwn(list, clientId);

/** The fingerprint when this client may use the certificate, otherwise null. */
export function trustedFingerprint(
  list: TrustedCertificates | null,
  clientId: string,
  certificate: string
): string | null {
  if (!list || !isListedClient(list, clientId)) return null;
  if (!certificateSchema.safeParse(certificate).success) return null;
  const fingerprint = createHash('sha256')
    .update(new X509Certificate(certificate).raw)
    .digest('hex');
  return list[clientId]?.includes(fingerprint) ? fingerprint : null;
}
