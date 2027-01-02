import type { Store } from '../db/store';
import { LumenError } from '../errors';
import { describeLocal, LOCAL_PROVIDERS, localBaseURL, setLocalBaseURL } from '../llm/local';
import { readMachine, readMachineNow } from '../local-ai/machine';
import { modelSettings } from '../local-ai/model-settings';
import type { RunsHere } from '../local-ai/runs-here';
import { describeTested } from '../local-ai/tested-model';
import type { Fetch } from '../net/pinned-fetch';
import type { Route } from './router';

/** Local model servers: their address, whether they answer and which models they have. */
export function localRoutes(store: Store, baseFetch?: Fetch, proof?: RunsHere): Route[] {
  const find = (id: string) => {
    const provider = LOCAL_PROVIDERS.find((item) => item.id === id);
    if (!provider) throw new LumenError('unknown_provider', 404);
    return provider;
  };
  const describe = async (provider: (typeof LOCAL_PROVIDERS)[number]) => {
    const status = await describeLocal(provider, localBaseURL(store, provider), baseFetch);
    return {
      id: provider.id,
      label: provider.label,
      defaultBaseURL: provider.defaultBaseURL,
      ...status,
      // While it is closed there is nothing to say.
      ...(provider.id === 'lmstudio' && status.state === 'running' && proof ? await linkOf(proof, status.baseURL) : {}),
      models: status.models.map((model) => {
        const context = model.loadedContext ?? modelSettings(store, provider.id, model.id).contextLength;
        const tested = provider.id === 'lmstudio' ? describeTested(model, modelSettings(store, provider.id, model.id)) : undefined;
        return { ...model, ...(context ? { context } : {}), ...(tested ? { tested } : {}) };
      }),
    };
  };
  const linkOf = async (proof: RunsHere, baseURL: string) => {
    const linkShown = await proof.shownLink(baseURL);
    return { linkShown, ...(linkShown === 'on' && { linked: true as const }) };
  };
  return [
    // For this screen only: nothing here is stored, logged or sent on.
    { method: 'GET', path: '/api/local-ai/machine', handle: () => readMachine() },
    { method: 'GET', path: '/api/local-ai/machine/now', handle: () => readMachineNow() },
    { method: 'GET', path: '/api/local-providers', handle: () => Promise.all(LOCAL_PROVIDERS.map(describe)) },
    { method: 'GET', path: '/api/local-providers/:id', handle: ({ params }) => describe(find(params.id as string)) },
    {
      method: 'PUT',
      path: '/api/local-providers/:id',
      handle: ({ params, body }) => {
        const provider = find(params.id as string);
        setLocalBaseURL(store, provider, body.baseURL);
        return describe(provider);
      },
    },
  ];
}
