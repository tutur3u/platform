import { X509Certificate } from 'node:crypto';

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const FINGERPRINT = /^[0-9a-f]{64}$/u;
const MAX_CLIENTS = 8;
const MAX_CERTIFICATES = 3;

/**
 * `SSO_SAML_TRUSTED_CERTIFICATES` as a release may publish it, or null when it
 * is missing or malformed. Every value this accepts, the runtime reader in
 * `apps/web/src/lib/sso/trusted-certificates.ts` accepts too; a value that
 * reader refuses closes SSO.
 */
export function parseTrustedCertificates(raw) {
  let list;
  try {
    list = JSON.parse(raw ?? '');
  } catch {
    return null;
  }
  if (list === null || typeof list !== 'object' || Array.isArray(list))
    return null;
  const entries = Object.entries(list);
  if (entries.length < 1 || entries.length > MAX_CLIENTS) return null;
  const valid = entries.every(
    ([client, fingerprints]) =>
      UUID.test(client) &&
      Array.isArray(fingerprints) &&
      fingerprints.length >= 1 &&
      fingerprints.length <= MAX_CERTIFICATES &&
      fingerprints.every(
        (value) => typeof value === 'string' && FINGERPRINT.test(value)
      )
  );
  return valid ? list : null;
}

/** The lowercase hex SHA-256 of the DER certificate. */
export const certificateFingerprint = (pem) =>
  new X509Certificate(pem).fingerprint256.replaceAll(':', '').toLowerCase();
