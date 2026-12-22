import 'server-only';
import { getCloudflareContext } from '@opennextjs/cloudflare/cloudflare-context';
import { type LoginIssuer, SsoError } from '@tuturuuu/sso';
import {
  kidSchema,
  requestSignature,
  SignerRefusal,
} from '@tuturuuu/sso/signer-client';

/** Leaves room for clock skew below the signer's 120-second maximum. */
const RESPONSE_LIFETIME_MS = 110_000;
const REQUEST_KEY = /^[A-Za-z0-9_-]{43}$/;

type SignerBinding = { fetch(request: Request): Promise<Response> };

function signerBinding(): SignerBinding | null {
  try {
    const env = getCloudflareContext().env as { SSO_SIGNER?: SignerBinding };
    return env.SSO_SIGNER ?? null;
  } catch {
    return null;
  }
}

/**
 * The signer Worker as this deployment may call it. The Worker holds the SAML
 * private key; this side holds the request HMAC key and the Ed25519 permit key.
 * Anything missing or malformed refuses before consent is spent.
 */
export async function prepareIssuer(
  transactionId: string
): Promise<LoginIssuer> {
  const binding = signerBinding();
  const requestKey = process.env.SSO_SIGNER_REQUEST_KEY ?? '';
  const permitKeyText = process.env.SSO_SIGNER_PERMIT_KEY ?? '';
  if (!binding || !REQUEST_KEY.test(requestKey) || !permitKeyText)
    throw new SsoError({ code: 'unavailable' });
  let permitKey: CryptoKey;
  try {
    permitKey = await crypto.subtle.importKey(
      'pkcs8',
      Buffer.from(permitKeyText, 'base64url'),
      { name: 'Ed25519' },
      false,
      ['sign']
    );
  } catch {
    throw new SsoError({ code: 'unavailable' });
  }
  const signer = {
    binding,
    // The only deployed signer; a permit for it is refused by any other.
    audience: 'production',
    requestKey: new Uint8Array(Buffer.from(requestKey, 'base64url')),
    permitKey,
  };
  return async ({ policy, profile, idp, request, identity, assurance }) => {
    const kid = kidSchema.safeParse(policy.kid);
    if (!kid.success) throw new SsoError({ code: 'unavailable' });
    const nowMs = Date.now();
    try {
      const signed = await requestSignature(
        signer,
        {
          client: policy.clientId,
          protocol: 'saml',
          transactionId,
          kid: kid.data,
          subject: identity.pairwiseSubject,
          attributes: {
            email: identity.email,
            firstName: identity.firstName,
            lastName: identity.lastName,
          },
          profile: {
            entityId: profile.entityId,
            acsUrl: profile.acsUrl,
            nameIdFormat: profile.nameIdFormat,
          },
          idp: { entityId: idp.entityId, ssoUrl: idp.ssoUrl },
          request: {
            id: request.id,
            issueInstant: request.issueInstant,
            forceAuthn: request.forceAuthn,
            ...(request.relayState === undefined
              ? {}
              : { relayState: request.relayState }),
          },
          assurance: {
            authenticatedAt: assurance.authenticatedAt,
            mfaVerifiedAt: assurance.mfaVerifiedAt,
          },
          notOnOrAfter: new Date(nowMs + RESPONSE_LIFETIME_MS).toISOString(),
        },
        nowMs
      );
      console.info('[sso] signer signed', signed.correlationId);
      return signed;
    } catch (error) {
      // A code and a correlation ID only; both are safe to log.
      console.error(
        '[sso] signer refused',
        error instanceof SignerRefusal
          ? `${error.code} ${error.correlationId}`
          : 'no answer'
      );
      throw new SsoError({ code: 'unavailable' });
    }
  };
}
