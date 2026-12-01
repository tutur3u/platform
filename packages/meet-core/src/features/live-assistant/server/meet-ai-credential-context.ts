import 'server-only';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import type {
  AiProviderBrokerPolicy,
  ResolverDeps,
} from '@tuturuuu/ai/routing';

export async function meetAiCredentialContext(
  environmentKey?: string
): Promise<ResolverDeps & { brokerPolicy: AiProviderBrokerPolicy }> {
  try {
    const { env } = await getCloudflareContext({ async: true });
    const bindings = env as {
      AI_PROVIDER_BROKER?: unknown;
      GOOGLE_GENERATIVE_AI_API_KEY?: string;
    };
    const broker = bindings.AI_PROVIDER_BROKER ?? null;
    // The deploy flag controls whether the broker is provisioned. Its presence
    // selects required mode, including when the binding is malformed.
    const brokerPolicy = broker === null ? 'legacy-env' : 'required';
    return {
      broker,
      brokerPolicy,
      environmentKey: (provider) =>
        brokerPolicy === 'legacy-env' && provider === 'google'
          ? (environmentKey ??
            bindings.GOOGLE_GENERATIVE_AI_API_KEY ??
            process.env.GOOGLE_GENERATIVE_AI_API_KEY)
          : undefined,
    };
  } catch {
    // An unreadable runtime context cannot prove the binding is absent.
    return {
      broker: null,
      brokerPolicy: 'required',
      environmentKey: () => undefined,
    };
  }
}
