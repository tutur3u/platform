import { z } from 'zod';
import packageJson from '../../package.json';
import type { Store } from '../db/store';
import type { BuiltinEmbeddings } from '../embeddings/builtin';
import { LumenError } from '../errors';
import { LOCAL_PROVIDERS, localBaseURL, probeLocal } from '../llm/local';
import { localFetch } from '../llm/local-fetch';
import type { Fetch } from '../net/pinned-fetch';
import { standalone } from '../standalone';
import { isLoopbackBaseURL } from './catalog';
import type { EngineRuntime, EngineUpdate, LmsCommand } from './lms-command';
import type { RuntimeId } from './runtime-artifacts';
import type { RuntimeSetup } from './runtime-install';

/** What runs models on this computer, only as far as it says so itself. Nothing is guessed. */
export interface Engine {
  id: RuntimeId | 'lumen';
  state: 'running' | 'stopped' | 'error' | 'missing' | 'ready';
  version?: string;
  /** Kinds of model file, as the engine names them. */
  formats: string[];
  /** The parts of LM Studio that do the work, each with its own version. */
  runtimes?: EngineRuntime[];
  /** Whether it offers a supported way to update from here. */
  updates: boolean;
  /** Whether Lumen can open its app. */
  open: boolean;
}

const LIST_MS = 1_500;
const COMMAND_MS = 20_000;
const versionReply = z.object({ version: z.string().regex(/^\d[\w.+-]{0,39}$/) });
const tagsReply = z.object({ models: z.array(z.object({ details: z.object({ format: z.string().regex(/^[\w-]{1,20}$/).optional().catch(undefined) }).optional().catch(undefined) })).max(2_000) });
const unique = (items: string[]) => [...new Set(items.map((item) => item.toUpperCase()))].sort();

async function ask<T>(baseURL: string, path: string, shape: z.ZodType<T>, fetcher?: Fetch) {
  try {
    const response = await localFetch(baseURL, fetcher)(new URL(baseURL).origin + path, { signal: AbortSignal.timeout(LIST_MS) });
    const parsed = response.ok ? shape.safeParse(await response.json()) : undefined;
    return parsed?.success ? parsed.data : undefined;
  } catch {
    return;
  }
}

/** The version of the Ollama that runs now. */
export const ollamaVersion = async (baseURL: string, fetcher?: Fetch) => (await ask(baseURL, '/api/version', versionReply, fetcher))?.version;

export class Engines {
  constructor(private readonly store: Store, private readonly setup: Pick<RuntimeSetup, 'describe' | 'canOpen' | 'open' | 'appVersion'>,
    private readonly builtin: Pick<BuiltinEmbeddings, 'downloaded'>, private readonly studio?: LmsCommand, private readonly fetcher?: Fetch) {}

  async list(): Promise<Engine[]> {
    return Promise.all([this.read('ollama'), this.read('lmstudio'), this.own()]);
  }

  private async read(id: RuntimeId): Promise<Engine> {
    const provider = LOCAL_PROVIDERS.find((item) => item.id === id)!;
    const baseURL = localBaseURL(this.store, provider);
    const here = isLoopbackBaseURL(baseURL);
    const { state } = await probeLocal(provider, baseURL, this.fetcher);
    const running = state === 'running';
    const engine: Engine = {
      id, formats: [], updates: false, open: here && this.setup.canOpen(id),
      state: running ? 'running' : state === 'error' ? 'error' : !here || this.setup.describe(id).installed ? 'stopped' : 'missing',
    };
    if (id === 'ollama') {
      if (!running) return engine;
      const [version, tags] = await Promise.all([ollamaVersion(baseURL, this.fetcher), ask(baseURL, '/api/tags', tagsReply, this.fetcher)]);
      return { ...engine, version, formats: unique(tags?.models.flatMap((item) => item.details?.format ?? []) ?? []) };
    }
    if (!here) return engine;
    engine.version = await this.setup.appVersion(id, AbortSignal.timeout(LIST_MS)).catch(() => undefined);
    // Its command line starts LM Studio when it is closed, so it is only asked while it runs.
    if (!running || !this.studio?.available()) return engine;
    const runtimes = await this.studio.runtimes(AbortSignal.timeout(COMMAND_MS)).catch(() => undefined);
    return runtimes?.length ? { ...engine, runtimes, formats: unique(runtimes.flatMap((item) => item.formats)), updates: true } : engine;
  }

  /** The part inside Lumen that reads text for related records. It comes and changes with Lumen. */
  private own(): Engine {
    if (standalone) return { id: 'lumen', state: 'missing', formats: [], updates: false, open: false };
    return { id: 'lumen', state: this.builtin.downloaded ? 'ready' : 'stopped', version: packageJson.dependencies['node-llama-cpp'], formats: ['GGUF'], updates: false, open: false };
  }

  /** LM Studio's command line, once it is known to be this computer's own and running. */
  private async command() {
    const provider = LOCAL_PROVIDERS.find((item) => item.id === 'lmstudio')!;
    const baseURL = localBaseURL(this.store, provider);
    if (!this.studio?.available() || !isLoopbackBaseURL(baseURL)) throw new LumenError('local_engine_update_unsupported', 409);
    if ((await probeLocal(provider, baseURL, this.fetcher)).state !== 'running') throw new LumenError('local_runtime_unavailable', 409);
    return this.studio;
  }

  /** Newer versions of the parts in use. This asks LM Studio, which asks its own servers. */
  async check(): Promise<EngineUpdate[]> {
    return (await this.command()).updates(AbortSignal.timeout(COMMAND_MS * 2));
  }

  /** LM Studio downloads and switches the parts itself. */
  async update(signal: AbortSignal) {
    const studio = await this.command();
    await studio.update(signal);
    signal.throwIfAborted();
    // It ends well even when one download did not, so ask again.
    if ((await studio.updates(signal)).length) throw new LumenError('local_engine_update_failed', 502);
  }

  open(id: string) {
    if ((id !== 'ollama' && id !== 'lmstudio') || !this.setup.canOpen(id)) throw new LumenError('local_runtime_missing', 409);
    return this.setup.open(id, AbortSignal.timeout(COMMAND_MS));
  }
}
