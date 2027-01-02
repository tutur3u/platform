import type { ModelName } from '../../shared/ai-models.ts';
import {
  type LocalModelsState,
  type LocalService,
  type LocalServiceId,
} from '../../shared/local-models.ts';
import { type LumenHost, openLumen } from '../ai-models/open-lumen.ts';
import { choices, isPaused } from '../ai-models/values.ts';
import { isTurnedOff } from '../chat/preferred.ts';
import { Failed, shaped } from '../engine/calls.ts';
import type { Page } from '../pages/bridge.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import { isSame, type KeptDownloads } from './kept-downloads.ts';
import {
  anything,
  FROM_PAGE,
  type Given,
  heldBy,
  jobs,
  known,
  loaded,
  machine,
  mind,
  type Name,
  ownModels,
  readersOf,
  runtime,
  services,
  termsOf,
  type Told,
} from './values.ts';
import type { Deletion, Yes } from './words.ts';

export type LocalModelsHost = LumenHost & {
  /** The question comes from the app itself, so no page can answer it. */
  askDelete(question: Deletion): Promise<boolean>;
  /** The yes to models that aren't on this Mac, for work without a question. */
  askYes(question: Yes): Promise<boolean>;
  /** The model that Chat offers first. */
  chosen(): ModelName | null;
  downloads: KeptDownloads;
};

const NAMES = Object.keys(FROM_PAGE) as Name[];
/** Reading alone. It needs no click, and Settings in front. */
const READS: readonly Name[] = ['localModels.state', 'localModels.jobs'];
const ASKS: readonly Name[] = ['localModels.delete', 'localModels.background'];

/**
 * The models on this Mac, for Settings alone. Each name here stands for the few
 * routes of the engine that are written beside it. A page names a service, a
 * model and a choice, and never an address, a path or a folder.
 */
export function localModelsTable(host: LocalModelsHost): OwnTable {
  const projects = new WeakMap<Page, string>();

  const run = async (
    name: Name,
    given: Given,
    isCurrent: () => boolean,
    page: Page
  ): Promise<unknown> => {
    const lumen = await openLumen(host, projects, page, isCurrent);
    const { still, get, change } = lumen;
    const { service, model } = given;

    const readJobs = async () => {
      const answer = await get('/api/local-ai/jobs');
      return shaped(() => jobs(answer));
    };
    const readServices = async () => {
      const answer = await get('/api/local-providers', 4_096 * 1_024);
      return shaped(() => services(answer));
    };
    const readMind = async () => {
      const answer = await get('/api/mind/status');
      return shaped(() => mind(answer));
    };
    const readOwn = async () => {
      const answer = await get('/api/settings');
      return shaped(() => ownModels(answer));
    };
    const stateOf = async (one: Told): Promise<LocalService['state']> => {
      if (!one.isHere) return 'elsewhere';
      if (one.state !== 'offline') return one.state;
      const answer = await get(`/api/local-ai/runtime/${one.id}`);
      return shaped(() => runtime(answer)).installed ? 'stopped' : 'missing';
    };
    /** This model as the service lists it now, only on this Mac. */
    const installed = async () => {
      const found = (await readServices()).find((one) => one.id === service);
      if (!found?.isHere) throw new Failed('local_loopback_required');
      if (found.state !== 'running')
        throw new Failed('local_runtime_unavailable');
      const it = found.models.find((one) => one.id === model);
      if (!it) throw new Failed('local_model_not_found');
      return { found, it };
    };
    /** One in memory may be answering now, for this app or for another one. */
    const isUnloaded = async () => {
      const answer = await get('/api/local-ai/loaded');
      const isOn = shaped(() => loaded(answer)).some(
        (one) =>
          one.provider === service &&
          (one.model === model || one.model === `${model}:latest`)
      );
      if (isOn) throw new Failed('local_model_loaded');
    };
    const isFree = async (id: LocalServiceId) => {
      if ((await readJobs())[id]?.state === 'working')
        throw new Failed('local_job_busy');
    };
    const act = (body: object) =>
      change(
        { method: 'POST', path: `/api/local-ai/runtime/${service}`, body },
        anything
      );
    const stop = () =>
      change(
        { method: 'DELETE', path: `/api/local-ai/jobs/${service}` },
        anything
      );
    /** Whether this service works on this model right now, and not on another. */
    const isWorking = async () => {
      const job = (await readJobs())[service];
      return job?.state === 'working' && job.progress?.model === model;
    };

    switch (name) {
      case 'localModels.jobs':
        return host.downloads.work(await readJobs());
      case 'localModels.state': {
        const [told, hardware, now, own, work, inMemory] = await Promise.all([
          readServices(),
          get('/api/local-ai/machine'),
          readMind(),
          readOwn(),
          readJobs(),
          get('/api/local-ai/loaded'),
        ]);
        const states = await Promise.all(told.map(stateOf));
        const on = shaped(() => loaded(inMemory));
        const list = told.map((one, at): LocalService => ({
          id: one.id,
          label: one.label,
          state: states[at] ?? 'error',
          models: one.models.map((it) => ({
            ...it,
            isOn: on.some(
              (two) => two.provider === one.id && two.model === it.id
            ),
          })),
        }));
        host.downloads.drop((kept) => {
          const job = work[kept.service];
          if (job?.state === 'working' && job.progress?.model === kept.model)
            return false;
          return list.some(
            ({ id, models }) =>
              id === kept.service &&
              models.some((it) => isSame(id, kept.model, it.id))
          );
        });
        return {
          ...host.downloads.work(work),
          services: list,
          machine: shaped(() => machine(hardware)),
          own,
          background: {
            running: now.settings.running,
            ai: now.settings.ai,
            waits: now.settings.ai && now.ai.first.length > 0,
            held:
              now.settings.running && now.settings.ai
                ? heldBy(readersOf(now.ai.models), told)
                : null,
          },
        } satisfies LocalModelsState;
      }
      case 'localModels.load': {
        const { it } = await installed();
        const purpose = it.kind === 'embedding' ? 'embeddings' : 'ask';
        await act({ action: 'load', model, purpose });
        host.downloads.loading(service, model);
        return null;
      }
      case 'localModels.unload': {
        await installed();
        const body = { provider: service, model };
        const path = '/api/local-ai/unload';
        return change({ method: 'POST', path, body }, anything);
      }
      case 'localModels.download': {
        // The click is the consent. No default changes when it is complete.
        await act({
          ...{ action: 'pull', model, purpose: 'ask' },
          ...{ consent: true, use: false },
        });
        host.downloads.started(service, model);
        return null;
      }
      case 'localModels.pause': {
        // Only Ollama goes on later with the parts that it has.
        if (service !== 'ollama')
          throw new Failed('local_settings_unsupported');
        return (await isWorking()) ? stop() : null;
      }
      case 'localModels.forget': {
        if (!host.downloads.has(service, model))
          throw new Failed('local_model_not_found');
        if (await isWorking()) await stop();
        host.downloads.drop(
          (one) => one.service === service && one.model === model
        );
        return null;
      }
      case 'localModels.delete': {
        if (service !== 'ollama')
          throw new Failed('local_settings_unsupported');
        const { found, it } = await installed();
        await isFree(service);
        await isUnloaded();
        const own = Object.values(await readOwn());
        const isUsed = [...own, host.chosen()].some(
          (one) => one?.provider === service && one.model === model
        );
        const { label } = found;
        const agreed = await host.askDelete({
          ...{ name: it.name ?? model, model, service: label },
          ...{ sizeBytes: it.sizeBytes, isUsed },
        });
        if (!agreed) throw new Failed('cancelled');
        still();
        await isUnloaded();
        const body = { provider: service, model, consent: true };
        const path = '/api/local-ai/delete';
        return change({ method: 'POST', path, body }, anything);
      }
      case 'localModels.start':
        return act({ action: 'start' });
      case 'localModels.openService':
        return change(
          {
            method: 'POST',
            path: `/api/local-ai/engines/${service}/open`,
            body: {},
          },
          anything
        );
      case 'localModels.assign': {
        const { job, chosen } = given;
        if (await isTurnedOff(get)) throw new Failed('turned_off');
        if (chosen) {
          const answer = await get('/api/models/choices', 4_096 * 1_024);
          const { models } = shaped(() => choices(answer));
          const isThere = models.some(
            (one) =>
              one.provider === chosen.provider && one.model === chosen.model
          );
          if (!isThere) throw new Failed('model_gone');
        }
        // A model that isn't on this Mac still waits for the yes to it.
        const values = {
          [`default.${job}.provider`]: chosen?.provider ?? null,
          [`default.${job}.model`]: chosen?.model ?? null,
        };
        const request = { path: '/api/settings', body: { values } };
        return change({ method: 'PUT', ...request }, anything);
      }
      case 'localModels.background': {
        const { part, on } = given;
        const answer = await get('/api/meta');
        if (shaped(() => isPaused(answer))) throw new Failed('paused');
        const set = (body: object) =>
          change({ method: 'PUT', path: '/api/mind/settings', body }, anything);
        if (part === 'running' || !on) return set({ [part]: on });
        if (await isTurnedOff(get)) throw new Failed('turned_off');
        const now = await readMind();
        if (!now.ai.models.other) throw new Failed('no_model');
        const readers = readersOf(now.ai.models);
        // No yes covers a computer behind LM Studio, so there is no question.
        const held = heldBy(readers, await readServices());
        if (held) throw new Failed(held);
        const away = readers.flatMap(({ label, model, place }) =>
          place === 'device' ? [] : [{ model, service: label }]
        );
        const daily = now.settings.aiDaily;
        if (away.length && !(await host.askYes({ models: away, daily })))
          throw new Failed('cancelled');
        still();
        // The engine compares this with what is so now, and else starts nothing.
        return set({ ai: true, seen: termsOf(now) });
      }
    }
  };

  return {
    names: NAMES,
    afterClick: NAMES.filter((name) => !READS.includes(name)),
    foregroundSettings: READS,
    asks: ASKS,
    async run(name, value, isCurrent, page) {
      const one = NAMES.find((known) => known === name);
      if (!one) return { ok: false, why: 'failed' };
      let given: Given;
      try {
        given = FROM_PAGE[one](value) as unknown as Given;
      } catch {
        return { ok: true, value: { code: 'invalid_request' } };
      }
      try {
        const answer = await run(one, given, isCurrent, page);
        return { ok: true, value: { value: answer ?? null } };
      } catch (error) {
        const code =
          error instanceof Failed ? known(error.message) : ('failed' as const);
        // The page is gone or the app locked, and nothing was changed.
        if (code === 'cancelled' && !isCurrent())
          return { ok: false, why: 'failed' };
        return { ok: true, value: { code } };
      }
    },
  };
}
