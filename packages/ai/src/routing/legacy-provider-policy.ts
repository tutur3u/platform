import { AsyncLocalStorage } from 'node:async_hooks';
import { type AiProviderBrokerPolicy, aiProviderBrokerPolicy } from './resolve';

const POLICY = Symbol.for('tuturuuu.ai-provider-broker.request-policy');
const runtime = globalThis as typeof globalThis & {
  [POLICY]?: AsyncLocalStorage<AiProviderBrokerPolicy>;
};
const requestPolicy = (runtime[POLICY] ??=
  new AsyncLocalStorage<AiProviderBrokerPolicy>());

export function allowsLegacyAiProvider(
  policy = aiProviderBrokerPolicy()
): boolean {
  return (
    policy === 'legacy-env' &&
    requestPolicy.getStore() !== 'required' &&
    aiProviderBrokerPolicy() === 'legacy-env'
  );
}

export function withAiProviderBrokerPolicy<T>(
  policy: AiProviderBrokerPolicy,
  run: (effectivePolicy: AiProviderBrokerPolicy) => T
): T {
  const effectivePolicy = allowsLegacyAiProvider(policy)
    ? 'legacy-env'
    : 'required';
  return requestPolicy.run(effectivePolicy, run, effectivePolicy);
}

export function bindAiProviderRoute<Input, Output>(
  policy: AiProviderBrokerPolicy | (() => AiProviderBrokerPolicy),
  run: (input: Input, policy: AiProviderBrokerPolicy) => Output
) {
  return (input: Input) =>
    withAiProviderBrokerPolicy(
      typeof policy === 'function' ? policy() : policy,
      (effectivePolicy) => run(input, effectivePolicy)
    );
}

export class LegacyAiProviderUnavailable extends Error {
  readonly code = 'provider_not_configured';
  readonly status = 503;

  constructor() {
    super('AI provider unavailable');
  }
}

export function assertLegacyAiProviderAllowed(policy?: AiProviderBrokerPolicy) {
  if (!allowsLegacyAiProvider(policy)) throw new LegacyAiProviderUnavailable();
}

export function legacyAiProviderRefusal(policy?: AiProviderBrokerPolicy) {
  return allowsLegacyAiProvider(policy)
    ? null
    : Response.json(
        { code: 'provider_not_configured', error: 'AI provider unavailable' },
        { status: 503 }
      );
}
