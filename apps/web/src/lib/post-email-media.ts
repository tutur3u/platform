import { createHmac, timingSafeEqual } from 'node:crypto';
import { resolveServerTokenSecrets } from '@tuturuuu/utils/app-coordination-token';
import { resolveTuturuuuWebAppUrl } from '@tuturuuu/utils/next-config';

/**
 * Links to the images and videos of a class post in its emails. Mailboxes
 * load them without signing in and whenever the email is opened, so they do
 * not expire; each opens only the one file its signature was made for.
 */

const LOCAL_DEVELOPMENT_SECRET =
  'tuturuuu-local-development-post-email-media-secret';

const secrets = () =>
  resolveServerTokenSecrets(
    [
      'TUTURUUU_APP_COORDINATION_SECRET',
      'NEXTAUTH_SECRET',
      'SUPABASE_SECRET_KEY',
      'SUPABASE_SERVICE_ROLE_KEY',
      'SUPABASE_SERVICE_KEY',
    ],
    {
      localDevelopmentSecret: LOCAL_DEVELOPMENT_SECRET,
      missingMessage: 'Missing TUTURUUU_APP_COORDINATION_SECRET',
    }
  );

const signatureOf = (mediaId: string, secret: string) =>
  createHmac('sha256', secret)
    .update(`post_email_media:v1:${mediaId}`)
    .digest();

export function createPostEmailMediaUrl(mediaId: string) {
  const url = new URL(
    `/api/email/post-media/${mediaId}`,
    resolveTuturuuuWebAppUrl()
  );
  url.searchParams.set(
    'signature',
    signatureOf(mediaId, secrets()[0]!).toString('base64url')
  );
  return url.toString();
}

export function isPostEmailMediaSignature(mediaId: string, signature: string) {
  const given = Buffer.from(signature, 'base64url');
  return secrets().some((secret) => {
    const expected = signatureOf(mediaId, secret);
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}
