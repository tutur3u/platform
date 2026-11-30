/**
 * The AI provider broker binding for server code, kept free of any framework.
 * Each app's framework adapter installs its Cloudflare service binding to the
 * secrets Worker once per request with `configureAiProviderBroker`. Without
 * one (local development, tests, a runtime that cannot hold a binding), every
 * request uses the caller's environment key, the platform path of today.
 */
import type { AiProviderBrokerBinding } from '@tuturuuu/utils/workspace-secrets/ai-provider-protocol';

const RUNTIME_KEY = Symbol.for('tuturuuu.ai-provider-broker.runtime');

interface RuntimeState {
  binding: AiProviderBrokerBinding | null;
}

function state(): RuntimeState {
  const holder = globalThis as typeof globalThis & {
    [RUNTIME_KEY]?: RuntimeState;
  };
  holder[RUNTIME_KEY] ??= { binding: null };
  return holder[RUNTIME_KEY];
}

/** Installs (or with `null`, clears) the current Worker's broker binding. */
export function configureAiProviderBroker(
  binding: AiProviderBrokerBinding | null | undefined
) {
  state().binding =
    binding &&
    typeof binding.resolveAiProvider === 'function' &&
    typeof binding.fetch === 'function'
      ? binding
      : null;
}

export function getAiProviderBroker(): AiProviderBrokerBinding | null {
  return state().binding;
}
