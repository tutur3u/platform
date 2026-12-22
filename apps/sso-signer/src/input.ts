export {
  kidSchema,
  type SignInput,
  signInputSchema,
} from '@tuturuuu/sso/signer-client';

/** `SSO_SIGNING_KEY_<KID>`: the kid upper-cased with `-` as `_`. */
export function signingKeySecretName(kid: string): string {
  return `SSO_SIGNING_KEY_${kid.toUpperCase().replaceAll('-', '_')}`;
}
