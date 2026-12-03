import 'server-only';
import { getCloudflareContext } from '@opennextjs/cloudflare';
import type {
  AiProviderBrokerPolicy,
  ResolverDeps,
} from '@tuturuuu/ai/routing';

import {
  meetAiBrokerPolicy,
  type MeetAiProviderEnv,
} from '../../../cloudflare/live/workspace-key';

export async function meetAiCredentialContext(environmentKey?: string): Promise<
  ResolverDeps & {
    brokerPolicy: AiProviderBrokerPolicy;
    workspaceKeysEnabled: boolean;
  }
> {
  try {
    const { env } = await getCloudflareContext({ async: true });
    const bindings = env as MeetAiProviderEnv;
    const broker = bindings.AI_PROVIDER_BROKER ?? null;
    const brokerPolicy = meetAiBrokerPolicy(bindings);
    return {
      broker,
      brokerPolicy,
      workspaceKeysEnabled: bindings.AI_BYOK_ENABLED === 'true',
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
      workspaceKeysEnabled: false,
      environmentKey: () => undefined,
    };
  }
}
