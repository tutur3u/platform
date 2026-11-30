/**
 * `@tuturuuu/ai/routing`: the one provider-credential layer for every AI
 * feature. See apps/docs/platform/ai/ai-provider-routing.mdx.
 */
export {
  AI_FEATURE_GROUPS,
  type AiFeatureKey,
  aiFeatureGroup,
} from './routing/features';
export {
  type AiAttemptContext,
  type AiAttemptRecord,
  type AiCandidate,
  AiFallbackExhaustedError,
  type AiFallbackOptions,
  type AiFallbackResult,
  type AiProviderFailure,
  classifyAiProviderFailure,
  runWithAiFallback,
} from './routing/fallback';
export {
  type AiCredential,
  type AiCredentialRequest,
  type AiCredentialResult,
  type AiProviderBrokerPolicy,
  type AiProviderFix,
  type AiProviderRefusal,
  BROKERED_API_KEY,
  createBrokeredFetch,
  invalidateAiCredentialCache,
  type ResolverDeps,
  resolveAiCredential,
} from './routing/resolve';
export {
  configureAiProviderBroker,
  getAiProviderBroker,
} from './routing/runtime';
export type {
  AiCredentialSource,
  AiProvider,
  AiProviderRefusalCode,
} from '@tuturuuu/utils/workspace-secrets/ai-provider-protocol';
