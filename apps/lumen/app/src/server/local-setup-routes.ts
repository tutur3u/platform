import type { Store } from '../db/store';
import type { BuiltinEmbeddings } from '../embeddings/builtin';
import { GEMMA } from '../embeddings/gemma-config';
import { LumenError } from '../errors';
import { LOCAL_PROVIDERS, localBaseURL, probeLocal } from '../llm/local';
import type { LocalJobs } from '../local-ai/jobs';
import { isSafeLocalModelId } from '../local-ai/catalog';
import { assertLoopback, canPull, modelPurpose, pullModel, useLocalModel, type ModelPurpose } from '../local-ai/model-pull';
import type { RuntimeId } from '../local-ai/runtime-artifacts';
import type { RuntimeSetup } from '../local-ai/runtime-install';
import type { Fetch } from '../net/pinned-fetch';
import { setSettings } from '../settings';
import type { Route } from './router';

function provider(id: string | undefined) {
  const found = LOCAL_PROVIDERS.find((item) => item.id === id);
  if (!found) throw new LumenError('unknown_provider', 404);
  return found;
}

function consent(value: unknown) {
  if (value !== true) throw new LumenError('local_consent_required', 409);
}

function saveModel(store: Store, id: RuntimeId, purpose: ModelPurpose, model: string) {
  const prefix = purpose === 'embeddings' ? purpose : `default.${purpose}`;
  setSettings(store, { [`${prefix}.provider`]: id, [`${prefix}.model`]: model });
  return model;
}

export function localSetupRoutes(store: Store, builtin: BuiltinEmbeddings, runtimes: RuntimeSetup, jobs: LocalJobs, fetcher?: Fetch): Route[] {
  return [
    {
      method: 'GET', path: '/api/local-ai/builtin',
      handle: () => ({ downloaded: builtin.downloaded && store.getSetting('embeddings.builtin.consent') === 'true', job: jobs.status('builtin') }),
    },
    {
      method: 'POST', path: '/api/local-ai/builtin',
      handle: ({ body }) => {
        consent(body.consent);
        return jobs.start('builtin', async (job) => {
          await builtin.download(job);
          job.signal.throwIfAborted();
          store.db.transaction(() => {
            store.setSetting('embeddings.builtin.consent', 'true');
            setSettings(store, { 'embeddings.provider': 'builtin', 'embeddings.model': GEMMA.model });
          })();
          return GEMMA.model;
        });
      },
    },
    {
      method: 'GET', path: '/api/local-ai/runtime/:id',
      handle: ({ params }) => {
        const { id } = provider(params.id);
        return { ...runtimes.describe(id), job: jobs.status(id) };
      },
    },
    {
      method: 'POST', path: '/api/local-ai/runtime/:id',
      handle: ({ params, body }) => {
        const local = provider(params.id);
        const id = local.id;
        const baseURL = localBaseURL(store, local);
        assertLoopback(baseURL);
        const port = new URL(baseURL).port || undefined;
        const install = body.action === 'install';
        if (install || body.action === 'start') {
          if (install) consent(body.consent);
          return jobs.start(id, async (job) => {
            const { signal } = job;
            if ((await probeLocal(local, baseURL, fetcher)).state === 'running') return undefined;
            signal.throwIfAborted();
            if (install) {
              await runtimes.install(id, job, port);
              if (id !== 'lmstudio' || process.platform !== 'darwin') return undefined;
            } else {
              await runtimes.start(id, signal, port);
            }
            const attempts = id === 'lmstudio' && process.platform === 'darwin' ? 16 : 4;
            for (let attempt = 0; attempt < attempts; attempt++) {
              signal.throwIfAborted();
              if ((await probeLocal(local, baseURL, fetcher)).state === 'running') return undefined;
              await Bun.sleep(300);
            }
            signal.throwIfAborted();
            throw new LumenError(id === 'lmstudio' ? 'local_lmstudio_enable_server' : 'local_start_failed', 502);
          });
        }
        const purpose = modelPurpose(body.purpose);
        if (body.action === 'pull') {
          consent(body.consent);
          const model = body.model;
          if (!canPull(id, model)) throw new LumenError('local_model_name');
          return jobs.start(id, async (job) => {
            const downloaded = await pullModel(id, baseURL, model, purpose, job, fetcher);
            job.signal.throwIfAborted();
            return saveModel(store, id, purpose, downloaded);
          }, { model, phase: 'preparing' });
        }
        if (body.action === 'use' && typeof body.model === 'string') {
          const model = body.model;
          if (!isSafeLocalModelId(model)) throw new LumenError('local_model_name');
          return jobs.start(id, async ({ signal }) => {
            const selected = await useLocalModel(id, baseURL, model, purpose, signal, fetcher);
            signal.throwIfAborted();
            return saveModel(store, id, purpose, selected);
          }, { model, phase: 'loading' });
        }
        throw new LumenError('invalid_request');
      },
    },
    {
      method: 'DELETE', path: '/api/local-ai/jobs/:id',
      handle: ({ params }) => jobs.cancel(params.id === 'builtin' ? 'builtin' : provider(params.id).id),
    },
  ];
}
