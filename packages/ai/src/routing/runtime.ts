/**
 * The AI provider broker binding for server code, kept free of any framework.
 * Each app's framework adapter installs its Cloudflare service binding to the
 * secrets Worker with `configureAiProviderBroker`. The resolver checks the
 * binding against the caller's explicit broker policy.
 */

const RUNTIME_KEY = Symbol.for('tuturuuu.ai-provider-broker.runtime');

interface RuntimeState {
  binding: unknown;
}

function state(): RuntimeState {
  const holder = globalThis as typeof globalThis & {
    [RUNTIME_KEY]?: RuntimeState;
  };
  holder[RUNTIME_KEY] ??= { binding: null };
  return holder[RUNTIME_KEY];
}

/** Keep malformed and absent bindings distinct for the resolver. */
export function configureAiProviderBroker(binding: unknown) {
  state().binding = binding ?? null;
}

export function getAiProviderBroker(): unknown {
  return state().binding;
}
