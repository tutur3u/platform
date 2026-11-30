import 'server-only';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import { type ResolverDeps } from '@tuturuuu/ai/routing';

export async function meetAiCredentialContext(): Promise<ResolverDeps> {
  try {
    const { env } = await getCloudflareContext({ async: true });
    const bindings = env as {
      AI_PROVIDER_BROKER?: NonNullable<ResolverDeps['broker']>;
      GOOGLE_GENERATIVE_AI_API_KEY?: string;
    };
    return {
      broker: bindings.AI_PROVIDER_BROKER ?? null,
      environmentKey: (provider) =>
        provider === 'google'
          ? (bindings.GOOGLE_GENERATIVE_AI_API_KEY ??
            process.env.GOOGLE_GENERATIVE_AI_API_KEY)
          : undefined,
    };
  } catch {
    return { broker: null };
  }
}
