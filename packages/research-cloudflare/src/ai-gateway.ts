import {
  isModelAllowed,
  type ModelCall,
  type ModelDescriptor,
  type ModelHost,
} from '@tuturuuu/research-core';
import { OpenAiCompatibleModelRouter } from './model-router';

export const gatewayModelHost = {
  id: 'deepinfra',
  displayName: 'DeepInfra',
  kind: 'gateway-routed-third-party',
} as const satisfies ModelHost;

export const researchModels = {
  extract: 'deepinfra/Qwen/Qwen3-VL-30B-A3B-Instruct',
  embed: 'deepinfra/BAAI/bge-m3',
} as const;

const models = [
  { id: researchModels.extract, purpose: 'extract', openness: 'open' },
  { id: researchModels.embed, purpose: 'embed', openness: 'open' },
] as const satisfies readonly Omit<ModelDescriptor, 'host' | 'boundaries'>[];

export function allowsCloudflareModel(
  call: ModelCall,
  purpose: ModelDescriptor['purpose']
): boolean {
  const model = models.find(({ id }) => id === call.modelId);
  return (
    model !== undefined &&
    call.hostId === gatewayModelHost.id &&
    isModelAllowed(
      call.policy,
      { ...model, host: gatewayModelHost, boundaries: ['cloudflare-test'] },
      call.boundary,
      purpose
    )
  );
}

export interface ResearchGatewayEnv {
  RESEARCH_GATEWAY_ACCOUNT_ID?: string;
  RESEARCH_GATEWAY_ID?: string;
  RESEARCH_GATEWAY_TOKEN?: string;
}

export function createAiGatewayRouter(
  env: ResearchGatewayEnv,
  request?: ConstructorParameters<typeof OpenAiCompatibleModelRouter>[1]
): OpenAiCompatibleModelRouter | null {
  const {
    RESEARCH_GATEWAY_ACCOUNT_ID: account,
    RESEARCH_GATEWAY_ID: id,
    RESEARCH_GATEWAY_TOKEN: token,
  } = env;
  if (
    !account ||
    !/^[a-f0-9]{32}$/i.test(account) ||
    !id ||
    id === 'default' ||
    !/^[a-z0-9][a-z0-9-]{0,62}$/.test(id) ||
    !token ||
    /\s/.test(token)
  )
    return null;

  // The reviewed custom provider points directly to the named serving host.
  // A fixed route avoids provider pools, aliases and model fallbacks.
  return new OpenAiCompatibleModelRouter(
    {
      host: gatewayModelHost,
      boundary: 'cloudflare-test',
      baseUrl: `https://gateway.ai.cloudflare.com/v1/${account}/${id}/custom-research-deepinfra/v1/openai`,
      headers: {
        'cf-aig-authorization': `Bearer ${token}`,
        'cf-aig-skip-cache': 'true',
        'cf-aig-collect-log': 'false',
        'cf-aig-max-attempts': '1',
      },
      models,
      upstreamModelId: (modelId) =>
        modelId.slice(gatewayModelHost.id.length + 1),
    },
    request
  );
}
