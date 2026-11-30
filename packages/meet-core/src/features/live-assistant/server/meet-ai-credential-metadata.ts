import type { AiCredential } from '@tuturuuu/ai/routing';
import type { Json } from '@tuturuuu/types';

export function meetAiCredentialMetadata(
  credential?: AiCredential
): Record<string, Json> {
  return credential
    ? {
        credentialSource: credential.source,
        credentialRef: credential.keyRef,
        billing: credential.billing,
      }
    : {};
}
