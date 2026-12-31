import type { Store } from '../db/store';
import type { BuiltinEmbeddings } from '../embeddings/builtin';
import { GEMMA } from '../embeddings/gemma-config';
import { LumenError } from '../errors';
import { describeLocal, LOCAL_PROVIDERS, localBaseURL, probeLocal } from '../llm/local';
import type { LocalJobs } from '../local-ai/jobs';
import { CURATED_LOCAL_MODELS, findInstalledModel, isLeftOut, isSafeLocalModelId } from '../local-ai/catalog';
import { hasDiskFor, ollamaFrom, ollamaMissing } from '../local-ai/download-check';
import { ollamaVersion } from '../local-ai/engines';
import { modelsFree } from '../local-ai/machine';
import { LmStudio } from '../local-ai/lm-studio';
import { deleteOllama, ollamaLoaded, sameOllama } from '../local-ai/ollama-context';
import { OllamaRun } from '../local-ai/ollama-run';
import { assertLoopback, canPull, modelPurpose, pullModel, useLocalModel, type ModelPurpose } from '../local-ai/model-pull';
import { loadPart, modelSettings, saveModelSettings } from '../local-ai/model-settings';
import { findPick } from '../local-ai/recommendations';
import { SetupChoices } from '../local-ai/setup-choice';
import { testedModel, testedSettings } from '../local-ai/tested-model';
import type { RuntimeSetup } from '../local-ai/runtime-install';
import type { Fetch } from '../net/pinned-fetch';
import type { Route } from './router';

function provider(id: string | undefined) {
  const found = LOCAL_PROVIDERS.find((item) => item.id === id);
  if (!found) throw new LumenError('unknown_provider', 404);
  return found;
}

/** The jobs one request chooses a model for. Generate and Ask can be set together. */
function purposes(body: Record<string, unknown>): ModelPurpose[] {
  if (!Array.isArray(body.purposes)) return [modelPurpose(body.purpose)];
  const all = [...new Set(body.purposes.map(modelPurpose))];
  if (!all.length || (all.length > 1 && all.includes('embeddings'))) throw new LumenError('invalid_request');
  return all;
}

/** A slow computer is not kept waiting for its speed check. */
const TIMING_MS = 90_000;
const DELETE_MS = 20_000;

function consent(value: unknown) {
  if (value !== true) throw new LumenError('local_consent_required', 409);
}

export function localSetupRoutes(store: Store, builtin: BuiltinEmbeddings, runtimes: RuntimeSetup, jobs: LocalJobs, fetcher?: Fetch, studio = new LmStudio(fetcher),
  timeModel?: (provider: string, model: string, signal: AbortSignal, background: boolean) => Promise<void>, ollama = new OllamaRun(fetcher), freeDisk = modelsFree): Route[] {
  const choices = new SetupChoices(store);
  /** Says before a download that it cannot work here. The size is known only for the models in Lumen's list. */
  const downloadable = async (local: ReturnType<typeof provider>, baseURL: string, model: string) => {
    if (local.id === 'ollama' && ollamaFrom(model) && ollamaMissing(local.id, model, await ollamaVersion(baseURL, fetcher))) throw new LumenError('local_ollama_old', 409);
    const size = CURATED_LOCAL_MODELS.find((item) => item.runtime === local.id && item.id.toLowerCase() === model.toLowerCase())?.sizeBytes;
    if (!size || hasDiskFor(size, await freeDisk(local.id))) return;
    // One that is already there needs no space.
    if (!findInstalledModel(local.id, (await describeLocal(local, baseURL, fetcher)).models, model)) throw new LumenError('local_disk', 409);
  };
  return [
    { method: 'GET', path: '/api/local-ai/jobs', handle: () => jobs.all() },
    {
      method: 'GET', path: '/api/local-ai/builtin',
      handle: () => ({ downloaded: builtin.downloaded && store.getSetting('embeddings.builtin.consent') === 'true', job: jobs.status('builtin') }),
    },
    {
      method: 'POST', path: '/api/local-ai/builtin',
      handle: ({ body }) => {
        consent(body.consent);
        return jobs.start('builtin', async (job) => {
          const save = choices.begin(['embeddings']);
          await builtin.download(job);
          job.signal.throwIfAborted();
          store.db.transaction(() => {
            store.setSetting('embeddings.builtin.consent', 'true');
            save('builtin', GEMMA.model);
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
        const wanted = purposes(body);
        const purpose = wanted[0]!;
        /** Sent only by the button a person presses after the memory check refused this model. It counts once. */
        const anyway = body.anyway === true;
        /** Loads a model that is in memory once more, with the length Lumen uses for it. Nothing is saved. */
        const again = body.action === 'load' && body.again === true;
        /** Loads a model that writes before it is put to work, so one that cannot run never replaces one that does. */
        const proven = async (model: string, signal: AbortSignal) => {
          if (purpose === 'embeddings') return useLocalModel(id, baseURL, model, purpose, signal, fetcher);
          if (id === 'lmstudio' && again) {
            const settings = loadPart(modelSettings(store, id, model));
            return (await studio.reload(baseURL, model, settings, settings, signal)).key;
          }
          if (id === 'lmstudio') return (await studio.ready(baseURL, model, loadPart(modelSettings(store, id, model)), signal, anyway))?.key ?? model;
          const found = await useLocalModel(id, baseURL, model, purpose, signal, fetcher);
          // In memory now, it is not checked again when it is asked something.
          await ollama.ready(baseURL, found, loadPart(modelSettings(store, id, found)), signal, { anyway, again });
          return found;
        };
        if (body.action === 'pull') {
          consent(body.consent);
          const model = body.model;
          if (!canPull(id, model)) throw new LumenError('local_model_name');
          return jobs.start(id, async (job) => {
            const save = choices.begin(wanted);
            await downloadable(local, baseURL, model);
            job.signal.throwIfAborted();
            // Downloading from the model list leaves the models in use as they are.
            const use = body.use !== false;
            const pick = body.setup === true ? findPick(id, model) : undefined;
            const downloaded = await pullModel(id, baseURL, model, purpose, job, fetcher, use && !pick);
            job.signal.throwIfAborted();
            if (!use) return undefined;
            if (!pick) return save(id, downloaded) ? downloaded : undefined;
            const { models } = await describeLocal(local, baseURL, fetcher);
            const installed = findInstalledModel(id, models, downloaded)?.id ?? downloaded;
            // The recommended settings, unless the person already chose their own for this model.
            if (id === 'lmstudio' && pick.context && !Object.keys(modelSettings(store, id, installed)).length) {
              saveModelSettings(store, id, installed, { contextLength: pick.context, ...(pick.reasoning ? { reasoning: pick.reasoning } : {}) });
            }
            job.report({ completed: 0, phase: 'loading', model });
            const selected = await proven(installed, job.signal);
            job.signal.throwIfAborted();
            if (!save(id, selected)) return undefined;
            // The model is in use now. A speed check that does not work changes nothing about that.
            if (purpose !== 'embeddings' && timeModel) {
              job.report({ completed: 0, phase: 'timing', model });
              await timeModel(id, selected, AbortSignal.any([job.signal, AbortSignal.timeout(TIMING_MS)]), true).catch(() => undefined);
            }
            return selected;
          }, { model, phase: 'preparing', ...(body.use === false ? {} : { purposes: wanted }) });
        }
        if ((body.action === 'use' || body.action === 'load') && typeof body.model === 'string') {
          const model = body.model;
          if (!isSafeLocalModelId(model)) throw new LumenError('local_model_name');
          if (isLeftOut(model)) throw new LumenError('local_model_left_out', 409);
          return jobs.start(id, async ({ signal }) => {
            const save = choices.begin(wanted);
            // A model we tested starts as it was tested, whoever downloaded it. A person's own choices stay.
            const tested = body.action === 'use' && id === 'lmstudio' && purpose !== 'embeddings' ? testedModel(model) : undefined;
            const saved = modelSettings(store, id, model);
            if (tested && saved.contextLength === undefined && saved.reasoning === undefined) saveModelSettings(store, id, model, { ...saved, ...testedSettings(tested) });
            const selected = await proven(model, signal);
            signal.throwIfAborted();
            // `load` only brings a model into memory and leaves the models in use as they are.
            return body.action !== 'load' && save(id, selected) ? selected : undefined;
          }, { model, phase: 'loading', ...(body.action === 'load' ? {} : { purposes: wanted }) });
        }
        throw new LumenError('invalid_request');
      },
    },
    {
      // Only Ollama offers this. Files of LM Studio are deleted there, and never by their place on the disk.
      method: 'POST', path: '/api/local-ai/delete', bodyLimit: 1_024,
      handle: async ({ body }) => {
        const local = provider(body.provider as string | undefined);
        consent(body.consent);
        const { model } = body;
        if (!isSafeLocalModelId(model)) throw new LumenError('local_model_name');
        if (local.id !== 'ollama') throw new LumenError('local_settings_unsupported', 409);
        const baseURL = localBaseURL(store, local);
        assertLoopback(baseURL);
        // A download or a load, from any project, may be using these files, and none begins until this is over.
        return jobs.hold(local.id, model, async (ended) => {
          const { models } = await describeLocal(local, baseURL, fetcher);
          if (!models.some((item) => item.id === model)) throw new LumenError('local_model_not_found', 409);
          const signal = AbortSignal.any([ended, AbortSignal.timeout(DELETE_MS)]);
          // An answer or another app may be using a model in memory. When Ollama does not say what is there, it counts as used.
          const loaded = await ollamaLoaded(baseURL, fetcher, signal);
          if (!loaded) throw new LumenError('local_runtime_unavailable', 502);
          if (loaded.some((item) => sameOllama(item.name, model))) throw new LumenError('local_model_loaded', 409);
          await deleteOllama(baseURL, model, signal, fetcher);
          // What it was chosen for stays chosen. Work without a model of its own could follow one on the internet.
          return { ok: true };
        });
      },
    },
    {
      method: 'DELETE', path: '/api/local-ai/jobs/:id',
      handle: ({ params }) => jobs.cancel(params.id === 'builtin' ? 'builtin' : provider(params.id).id),
    },
  ];
}
