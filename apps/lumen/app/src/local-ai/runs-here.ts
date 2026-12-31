import { z } from 'zod';
import { isOffline } from '../net/offline';
import { LumenError, NotSent, offlineOn } from '../errors';
import { localFetch, type LocalReply } from '../llm/local-fetch';
import type { Fetch } from '../net/pinned-fetch';
import { isLoopbackBaseURL } from './catalog';
import { ollamaRemote, runsElsewhere } from './ollama-context';

/** `off`: LM Studio works alone. `on`: another computer that was linked with it can do the work. */
export type LinkState = 'off' | 'on' | 'unknown';
/** What LM Studio's own command says about the link of the server at this port. */
export type AskLink = (port: string, signal: AbortSignal) => Promise<LinkState>;

export interface BeforeSending { /** Nobody asked for this now. */ unasked?: boolean; last?: () => void; /** Asked instead where the project needs no proof. */ unproven?: () => void; refused?: (error: unknown) => unknown }

const ASK_MS = 10_000;
const LINK_MS = 5_000;
/** A page asks more often than the link changes. A request with somebody's words never goes by this. */
const SHOWN_MS = 30_000;
/** Where a person's words go. What comes before it is the server that has to say where the model runs. */
const ASKED = /\/(?:api\/(?:chat|embed)|v1\/(?:chat\/completions|embeddings))$/;

/** The first Bun that asks a server directly when it is told to (`local-fetch.ts`). An older one takes the proxy of the environment without a word. */
const DIRECT_FROM = '1.4.3';
const PROXIES = ['http_proxy', 'https_proxy', 'all_proxy'].flatMap((name) => [name, name.toUpperCase()]);
/** Whether a request to this computer could go through a proxy, which can be another computer. */
export const throughProxy = (version = Bun.version, env: Record<string, string | undefined> = process.env) =>
  Bun.semver.order(version, DIRECT_FROM) < 0 && PROXIES.some((name) => Boolean(env[name]?.trim()));

/** The only reasons for which LM Studio does not start the link. Without one it connects again by itself. */
const kept = z.enum(['deviceDisabled', 'notLoggedIn', 'noAccess', 'badVersion']);
const linkStatus = z.object({
  status: z.enum(['offline', 'starting', 'online', 'stopping']), issues: z.array(kept).max(20),
  peers: z.array(z.object({ status: z.enum(['connected', 'disconnected']) })).max(1_000),
});
/** Ollama names the format of the files of a model it has here. */
const ollamaModel = z.object({ ...ollamaRemote, details: z.object({ format: z.string().optional() }).optional() });
const studioModels = z.object({ models: z.array(z.object({ key: z.string() })).max(2_000) });

function read<T>(shape: z.ZodType<T>, text: string): T | undefined {
  try { return shape.safeParse(JSON.parse(text)).data; } catch { return; }
}

/** Reads `lms link status --json`, which is the first line. Anything it does not know, a new word included, is no proof. */
export function readLink(text: string): LinkState {
  const said = read(linkStatus, text.split('\n', 1)[0]!);
  if (!said) return 'unknown';
  return said.status === 'offline' && said.issues.length > 0 && !said.peers.some((peer) => peer.status === 'connected') ? 'off' : 'on';
}

/**
 * A project that stays on this computer sends a person's words to a program at a local address only with proof, asked for
 * right before each request, that the model runs here: Ollama has to know the model and name no other computer, and LM Studio
 * has to say that its link is off. No clear answer is no proof. A tunnel, or a program that only pretends to be one of the
 * two, cannot be told apart. With `provesOwnWork`, as in the desktop app, what nobody asked for goes to LM Studio only with
 * this proof in every project: a link can be turned on at any time, and no yes covers the computers behind it.
 */
export class RunsHere {
  private readonly shown = new Map<string, { until: number; state: Promise<LinkState> }>();

  constructor(private readonly staysHere: () => boolean, private readonly askLink?: AskLink, private readonly fetcher?: Fetch, private readonly proxied = throughProxy, private readonly provesOwnWork = false) {}

  /** Projects that may use the cloud go on without it. */
  needed(provider: string, unasked = false) { return isOffline() || this.staysHere() || (this.provesOwnWork && unasked && provider === 'lmstudio'); }

  /** Throws without proof. `at` is the address of the server without the path of a question. */
  async prove(provider: string, at: string, model: string, signal: AbortSignal) {
    if (!isLoopbackBaseURL(at)) throw isOffline() ? offlineOn() : new LumenError(this.staysHere() ? 'project_stays_here' : 'local_link_unknown', 409);
    if (this.proxied()) throw new LumenError('local_proxy', 409);
    if (provider === 'ollama') await this.ollama(at, model, signal);
    else if (provider === 'lmstudio') await this.studio(at, signal);
    else throw new LumenError('local_server_unknown', 409);
    signal.throwIfAborted();
  }

  /**
   * A `fetch` for questions to one model. `last` is asked after the proof, which takes a while, and throws once the question
   * is not to be sent. `refused` can put a refusal in other words, for a try that comes after one that went out.
   */
  through(provider: string, model: string, base: Fetch = fetch, { unasked, last, unproven, refused = (error) => error }: BeforeSending = {}): Fetch {
    const held = (failed: unknown) => {
      const error = refused(failed);
      return error instanceof LumenError ? new NotSent(error.code, error.status) : error;
    };
    return async (input, init) => {
      if (!this.needed(provider, unasked)) {
        try { unproven?.(); } catch (error) { throw held(error); }
        return base(input, init);
      }
      const url = new URL(input instanceof Request ? input.url : input);
      const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined) ?? new AbortController().signal;
      try {
        if (!ASKED.test(url.pathname)) throw new LumenError('local_server_unknown', 409);
        await this.prove(provider, url.origin + url.pathname.replace(ASKED, ''), model, signal);
        last?.();
      } catch (error) {
        throw held(error);
      }
      // The command looked at this address. The name can also lead to another program at the same port.
      if (provider === 'lmstudio') url.hostname = '127.0.0.1';
      return base(input instanceof Request ? new Request(url, input) : url, init);
    };
  }

  /** For a page: whether another computer can do LM Studio's work now. */
  async linked(baseURL: string) { return await this.shownLink(baseURL) === 'on'; }

  /** For a page: what LM Studio said about its link a moment ago. No request goes by it. */
  async shownLink(baseURL: string): Promise<LinkState> {
    if (!isLoopbackBaseURL(baseURL)) return 'unknown';
    const { port } = new URL(baseURL);
    const known = this.shown.get(port);
    if (known && known.until > Date.now()) return known.state;
    const state = this.link(baseURL, AbortSignal.timeout(LINK_MS)).catch((): LinkState => 'unknown');
    this.shown.set(port, { until: Date.now() + SHOWN_MS, state });
    return state;
  }

  private async ollama(at: string, model: string, signal: AbortSignal) {
    const reply: LocalReply = {};
    const response = await localFetch(at, this.fetcher, reply)(`${at}/api/show`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model }), signal: AbortSignal.any([signal, AbortSignal.timeout(ASK_MS)]),
    });
    if (reply.cause === 'provider_model_not_found') throw new LumenError(reply.cause, 502);
    if (response.status >= 500) throw new LumenError('provider_error', 502, `HTTP ${response.status}`);
    const found = response.ok ? read(ollamaModel, await response.text()) : undefined;
    if (found && runsElsewhere(found)) throw new LumenError('local_model_elsewhere', 409);
    if (!found?.details?.format) throw isOffline() ? offlineOn('offline_unproven') : new LumenError('local_server_unknown', 409);
  }

  private async studio(at: string, signal: AbortSignal) {
    const response = await localFetch(at, this.fetcher)(`${at}/api/v1/models`, { signal: AbortSignal.any([signal, AbortSignal.timeout(ASK_MS)]) });
    if (new URL(at).origin !== at || !response.ok || !read(studioModels, await response.text())) throw new LumenError('local_server_unknown', 409);
    const state = await this.link(at, signal);
    if (state !== 'off') throw new LumenError(state === 'on' ? 'local_link_on' : 'local_link_unknown', 409);
  }

  /** The command only looks at 127.0.0.1. Ends in time even when the command does not. */
  private async link(at: string, signal: AbortSignal): Promise<LinkState> {
    const { hostname, port, protocol } = new URL(at);
    if (!this.askLink || (hostname !== 'localhost' && hostname !== '127.0.0.1')) return 'unknown';
    const stop = AbortSignal.any([signal, AbortSignal.timeout(LINK_MS)]);
    const over = Promise.withResolvers<LinkState>();
    const end = () => over.resolve('unknown');
    if (stop.aborted) end();
    else stop.addEventListener('abort', end, { once: true });
    try {
      return await Promise.race([this.askLink(port || (protocol === 'https:' ? '443' : '80'), stop).catch((): LinkState => 'unknown'), over.promise]);
    } finally {
      stop.removeEventListener('abort', end);
    }
  }
}
