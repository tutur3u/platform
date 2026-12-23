import { X509Certificate } from 'node:crypto';
import { z } from 'zod';

export const SAML = {
  protocol: 'urn:oasis:names:tc:SAML:2.0:protocol',
  assertion: 'urn:oasis:names:tc:SAML:2.0:assertion',
  metadata: 'urn:oasis:names:tc:SAML:2.0:metadata',
  signature: 'http://www.w3.org/2000/09/xmldsig#',
  redirect: 'urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect',
  post: 'urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST',
  persistent: 'urn:oasis:names:tc:SAML:2.0:nameid-format:persistent',
  email: 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress',
  unspecified: 'urn:oasis:names:tc:SAML:1.1:nameid-format:unspecified',
  mfa: 'https://refeds.org/profile/mfa',
  rsaSha256: 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256',
  sha256: 'http://www.w3.org/2001/04/xmlenc#sha256',
  exclusive: 'http://www.w3.org/2001/10/xml-exc-c14n#',
  enveloped: 'http://www.w3.org/2000/09/xmldsig#enveloped-signature',
} as const;

// XML 1.0 characters only, including for strings serialized by a DOM library.
export const xmlText = z
  .string()
  .min(1)
  .max(2048)
  .refine(
    (s) =>
      Array.from(s).every((character) => {
        const code = character.codePointAt(0) ?? 0;
        return (
          [9, 10, 13].includes(code) ||
          (code >= 32 && code <= 0xd7ff) ||
          (code >= 0xe000 && code <= 0xfffd) ||
          (code >= 0x10000 && code <= 0x10ffff)
        );
      }),
    'Invalid XML characters'
  );
export const samlIdSchema = z
  .string()
  .regex(/^[A-Za-z_][A-Za-z0-9_.-]{0,127}$/)
  .brand<'SamlId'>();
// SAML entity IDs are arbitrary absolute URIs (SAML Core 8.3.6), so any RFC 3986
// scheme is accepted except script, data and local-file schemes. Entity IDs
// are identifiers only; links and navigation use https-only endpoint fields.
const ENTITY_ID_SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/;
const BLOCKED_ENTITY_ID_SCHEMES = new Set([
  'javascript:',
  'data:',
  'vbscript:',
  'file:',
]);
const hasControlOrSpace = (s: string) =>
  Array.from(s).some((character) => {
    const code = character.codePointAt(0) ?? 0;
    return (
      code <= 0x20 || (code >= 0x7f && code <= 0x9f) || /\s/u.test(character)
    );
  });
export const entityIdSchema = xmlText.refine((s) => {
  const scheme = ENTITY_ID_SCHEME.exec(s)?.[0].toLowerCase();
  if (!scheme || BLOCKED_ENTITY_ID_SCHEMES.has(scheme) || hasControlOrSpace(s))
    return false;
  try {
    return new URL(s).protocol === scheme;
  } catch {
    return false;
  }
}, 'Expected absolute entity URI');
/**
 * A service provider names itself, and some use an opaque ID instead of a URI
 * (Claude's connections do). Letters, digits, `.`, `_` and `-` only: no
 * scheme, path or white space can appear, and every comparison is exact.
 */
export const spEntityIdSchema = z.union([
  entityIdSchema,
  z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{7,254}$/),
]);
/** Persistent by default; email only for a service provider that requires it. */
export const nameIdFormatSchema = z.enum([SAML.persistent, SAML.email]);
export type NameIdFormat = z.infer<typeof nameIdFormatSchema>;
export const endpointSchema = z
  .string()
  .max(2048)
  .refine((s) => {
    try {
      const u = new URL(s);
      return (
        u.protocol === 'https:' &&
        !u.username &&
        !u.password &&
        !s.includes('#') &&
        !u.port &&
        !s.includes('*') &&
        u.href === s
      );
    } catch {
      return false;
    }
  }, 'Expected canonical HTTPS endpoint without credentials, fragment, or custom port');

export const certificateSchema = z
  .string()
  .max(16384)
  .refine((s) => {
    try {
      if (
        !/^-----BEGIN CERTIFICATE-----\r?\n[A-Za-z0-9+/\r\n=]+-----END CERTIFICATE-----\s*$/.test(
          s
        )
      )
        return false;
      const cert = new X509Certificate(s);
      return (
        cert.publicKey.asymmetricKeyType === 'rsa' &&
        (cert.publicKey.asymmetricKeyDetails?.modulusLength ?? 0) >= 2048
      );
    } catch {
      return false;
    }
  }, 'Expected RSA X.509 certificate (at least 2048 bits)');

export const spProfileSchema = z
  .object({
    entityId: spEntityIdSchema,
    acsUrl: endpointSchema,
    nameIdFormat: nameIdFormatSchema,
    requestSigning: z.discriminatedUnion('mode', [
      z
        .object({ mode: z.literal('required'), certificate: certificateSchema })
        .strict(),
      z.object({ mode: z.literal('unsigned') }).strict(),
    ]),
  })
  .strict()
  .readonly();
export type SpProfile = z.infer<typeof spProfileSchema>;

export const idpConfigSchema = z
  .object({
    entityId: entityIdSchema,
    ssoUrl: endpointSchema,
    signingCertificate: certificateSchema,
    // Rollover certificates published in metadata beside the signing one;
    // never used to sign.
    rolloverCertificates: z.array(certificateSchema).max(2).optional(),
  })
  .strict()
  .readonly();
export type IdpConfig = z.infer<typeof idpConfigSchema>;

export const validatedRequestSchema = z
  .object({
    id: samlIdSchema,
    issuer: spEntityIdSchema,
    destination: endpointSchema,
    acsUrl: endpointSchema,
    issueInstant: z.iso.datetime(),
    forceAuthn: z.boolean(),
    nameIdFormat: nameIdFormatSchema,
    allowCreate: z.boolean(),
    binding: z.enum(['redirect', 'post']),
    provenance: z.enum(['signed', 'unsigned']),
    relayState: z.string().max(80).optional(),
  })
  .strict()
  .readonly();
export type ValidatedRequest = z.infer<typeof validatedRequestSchema>;

export const identitySchema = z
  .object({
    // Persistence allocates this random value once per (client, Auth user).
    pairwiseSubject: z.union([z.uuid(), z.string().regex(/^[0-9a-f]{64}$/)]),
    email: z.email().max(254),
    firstName: xmlText.max(128),
    lastName: xmlText.max(128),
  })
  .strict();
/** How long one authenticator check counts for sign-ins, inclusive: seven days. */
export const MFA_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;
export const assuranceSchema = z
  .object({
    method: z.literal('totp-mfa'),
    authenticatedAt: z.iso.datetime(),
    mfaVerifiedAt: z.iso.datetime(),
  })
  .strict();
/** Async so a remote signer (for example a Worker) can implement the port. */
export type SamlSigner = (input: {
  xml: string;
  id: z.infer<typeof samlIdSchema>;
  kind: 'Assertion' | 'Response';
}) => Promise<string>;
export interface ProtocolDependencies {
  now: () => Date;
  generateId: () => string;
  signer: SamlSigner;
}

export function requireProtocol(
  condition: unknown,
  code: string
): asserts condition {
  if (!condition) throw new Error(`SAML_${code}`);
}

export function requireCurrentCertificate(pem: string, now: Date): void {
  const cert = new X509Certificate(pem);
  requireProtocol(
    now.getTime() >= Date.parse(cert.validFrom) &&
      now.getTime() < Date.parse(cert.validTo),
    'CERTIFICATE_EXPIRED'
  );
}

export function requireFreshRequest(
  request: ValidatedRequest,
  now: Date
): void {
  const age = now.getTime() - Date.parse(request.issueInstant);
  requireProtocol(age >= -30_000 && age <= 300_000, 'REQUEST_EXPIRED');
}
