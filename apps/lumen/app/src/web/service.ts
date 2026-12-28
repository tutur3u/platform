import type { AuditInput } from '../audit/store';
import type { ChatScope } from '../chat/types';
import type { Store } from '../db/store';
import { LumenError } from '../errors';
import { askedKey } from '../generate/asked-key';
import { localDay } from '../guidance/facts';
import { isOffline, refuseOffline } from '../net/offline';
import type { Fetch } from '../net/pinned-fetch';
import { hostOf, type Networks, publicHost, publicUrl, type Resolve, resolvePublic } from '../net/public-address';
import type { SecretStore } from '../secrets/store';
import type { ProjectKeys } from '../shared/keys';
import { ownKeyUnreadable } from '../secrets/store-errors';
import { settingValues } from '../settings';
import { Firecrawl, FIRECRAWL } from './firecrawl';
import { markUsed, usedWeb } from './ours';
import { CREDITS } from './types';

const TODAY = 'web.today';

interface Today { day: string; credits: number; searches: number; pages: number }

export interface WebStatus {
  on: boolean;
  /** The project stays on this computer, so nothing goes to the web, whatever `on` says. */
  here: boolean;
  /** The web works only in Lumen on a Mac for now, and this is another system. */
  elsewhere?: true;
  /** Something of the web came into this project once, so it asks no model of Tuturuuu AI Studio any more. */
  used?: true;
  key: boolean;
  /** Credits a day, and what this day took so far. */
  daily: number;
  today: Omit<Today, 'day'>;
}

export interface WebOptions {
  store: Store;
  /** The first project's. All projects count against one limit a day. */
  shared: Store;
  /** `lost` says that a key of the project's own cannot be read. */
  secrets: Pick<SecretStore, 'get' | 'has'> & Partial<Pick<ProjectKeys, 'lost'>>;
  audit?: (event: AuditInput) => void;
  now?: () => number;
  /** Replaced in tests. */
  fetch?: Fetch;
  resolve?: Resolve;
  networks?: Networks;
  platform?: string;
}

/** The way to the web: whether it is on, what it may cost a day, and the only place that sends anything there. */
export class WebAccess {
  private readonly provider: Firecrawl;
  /** By chat, the words that were held back from a search and wait for the person. Only in memory, as a record can hold them. */
  private readonly held = new Map<string, string>();
  /** By chat, the words the person saw and allowed. Only until something came from the web, or Lumen ends. */
  private readonly allowed = new Map<string, string>();
  /** What was deleted for good when these words came. */
  private erasures: string;
  private readonly now: () => number;

  constructor(private readonly options: WebOptions) {
    this.provider = new Firecrawl(options.fetch);
    this.now = options.now ?? Date.now;
    this.erasures = options.store.erasures;
  }

  /** Not tried on other systems yet, so it is refused there, whatever the setting says. */
  private get elsewhere() { return (this.options.platform ?? process.platform) !== 'darwin'; }
  private get enabled() { return !this.elsewhere && settingValues(this.options.store)['web.enabled'] === true; }
  /** A project that stays on this computer has no web. The switch keeps its place for later. */
  get on() { return this.enabled && !isOffline() && !this.options.store.staysHere; }

  /** Refuses where the web does not work, before anything is saved or sent. */
  works() { if (this.elsewhere) throw new LumenError('web_elsewhere', 409); }
  private open() {
    this.works();
    refuseOffline();
    if (!this.on) throw new LumenError('web_off', 409);
  }

  /** Only a chat about everything uses the web. One that a person limited to some datasets or records stays with those. */
  fits(scope: ChatScope) { return scope.kind === 'all' && !isOffline() && !this.options.store.staysHere && !this.elsewhere; }
  usable(scope: ChatScope) { return this.on && this.fits(scope); }

  /** They can be of a record that was deleted for good since. Nothing says of which one, so all of them go. */
  private heed() {
    const { erasures } = this.options.store;
    if (erasures === this.erasures) return;
    this.erasures = erasures;
    this.held.clear();
    this.allowed.clear();
  }

  /** Changes with every deletion for good. */
  get erased() { return this.options.store.erasures; }
  /** What waits for a yes. An empty text takes it back. From an answer that began before a deletion (`since`) nothing waits. */
  hold(chat: string, words: string, since = this.erased) {
    this.heed();
    if (words && since === this.erased) this.held.set(chat, words);
    else this.held.delete(chat);
  }
  waiting(chat: string) { this.heed(); return this.held.get(chat) ?? ''; }
  allows(chat: string) { this.heed(); return this.allowed.get(chat) ?? ''; }
  /** Something of the web is about to reach a model. From here on the project keeps away from Tuturuuu's servers, also when all of it is deleted. */
  came() { markUsed(this.options.store); }
  /** A yes is for one time: what comes from the web can lead the model to ask for more. */
  spent(chat: string) { this.allowed.delete(chat); }

  /** `words` are those the person had in front of them. Others may wait by now, and nobody allowed those. */
  agree(chat: string, yes: boolean, words = '') {
    if (yes && (!words || words !== this.waiting(chat))) throw new LumenError('web_words_changed', 409);
    if (yes) this.allowed.set(chat, words);
    else this.allowed.delete(chat);
    this.held.delete(chat);
    this.options.audit?.({ actor: 'user', action: yes ? 'web.records_allowed' : 'web.records_refused', entity: chat, outcome: 'accepted' });
  }

  /** Off, without a limit of its own, and the keys go right after it. That the project used the web stays known. */
  forget() {
    const { store, shared } = this.options;
    for (const key of ['web.enabled', 'web.dailyCredits']) store.setSetting(key, null);
    shared.setSetting(TODAY, null);
    this.held.clear();
    this.allowed.clear();
  }

  async status(): Promise<WebStatus> {
    const { day: _, ...today } = this.today();
    return { on: this.enabled, here: this.options.store.staysHere, ...(this.elsewhere ? { elsewhere: true as const } : {}), ...(usedWeb(this.options.store) ? { used: true as const } : {}), key: await this.options.secrets.has(FIRECRAWL), daily: this.daily, today };
  }

  /** `checked` are words that passed `checkQuery`, or fixed ones of Lumen. */
  search(checked: string, signal: AbortSignal) {
    return this.paid('search', CREDITS.search, signal, (key) => this.provider.search(checked, key, signal), (value) => value.credits);
  }

  /** An address from a search or from the person's own message. It is looked at before it leaves, and the one it led to when it is back. */
  async read(address: string, signal: AbortSignal) {
    const url = await this.outside(address, signal);
    const page = await this.paid('page', CREDITS.page + CREDITS.filePages, signal, (key) => this.provider.read(url.href, key, signal), (value) => value.credits);
    return { ...page, url: (await this.outside(page.url, signal)).href };
  }

  private async outside(address: string, signal: AbortSignal) {
    const { resolve, networks } = this.options;
    // Looking up a name also tells somebody.
    this.open();
    const url = publicUrl(address);
    if (!url || !publicHost(hostOf(url), networks)) throw new LumenError('web_address', 403);
    // A name of the network at home or at work stays here: it is looked up before anyone else hears of it.
    const place = await resolvePublic(hostOf(url), signal, resolve, networks).catch(() => undefined);
    signal.throwIfAborted();
    if (!place) throw new LumenError('web_address', 403);
    return url;
  }

  private get daily() { return settingValues(this.options.store)['web.dailyCredits'] as number; }

  private today(): Today {
    const day = localDay(this.now());
    try {
      const kept = JSON.parse(this.options.shared.getSetting(TODAY) ?? '') as Today;
      if (kept.day === day && [kept.credits, kept.searches, kept.pages].every((value) => Number.isFinite(value) && value >= 0)) return kept;
    } catch { /* Nothing was counted yet. */ }
    return { day, credits: 0, searches: 0, pages: 0 };
  }

  private count(change: (today: Today) => Today) {
    const { shared } = this.options;
    shared.db.transaction(() => shared.setSetting(TODAY, JSON.stringify(change(this.today())))).immediate();
  }

  /** The most it can cost is taken before it leaves and corrected afterwards. When nothing says what it cost, it stays the most. */
  private async paid<T>(what: 'search' | 'page', most: number, signal: AbortSignal, send: (key: string | null) => Promise<T>, cost: (value: T) => number): Promise<T> {
    this.open();
    // Without this it would go on without a key, which nobody chose.
    if (this.options.secrets.lost?.(FIRECRAWL)) throw ownKeyUnreadable();
    const key = await this.options.secrets.has(FIRECRAWL) ? await askedKey(this.options.secrets, FIRECRAWL, signal) : null;
    // It can be turned off while the system asks for the key.
    this.open();
    signal.throwIfAborted();
    this.count((today) => {
      if (today.credits + most > this.daily) throw new LumenError('web_daily', 409);
      return { ...today, credits: today.credits + most, searches: today.searches + Number(what === 'search'), pages: today.pages + Number(what === 'page') };
    });
    let outcome = 'accepted';
    try {
      const value = await send(key);
      const back = most - cost(value);
      if (back) this.count((today) => ({ ...today, credits: Math.max(0, today.credits - back) }));
      return value;
    } catch (error) {
      outcome = error instanceof LumenError ? error.code : 'web_failed';
      throw error;
    } finally {
      // Neither words nor addresses: the list of activity outlives the chat.
      this.options.audit?.({ actor: 'model', action: what === 'search' ? 'web.search' : 'web.page', outcome });
    }
  }
}
