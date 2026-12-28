import {
  isTeamScreen,
  TEAM_SCREENS,
  type TeamAnswer,
  type TeamScreenId,
  type TeamSwitch,
} from '../../shared/team/screens.ts';
import type { AskPerson } from '../account-person.ts';
import { accountTurns, type InTurn } from '../account-turns.ts';
import type { WebFor } from '../account-web.ts';
import type { KnownAnswer } from '../known-answer.ts';
import { isLocked, onLockNews } from '../lock/state.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import { only } from './fields.ts';
import type { TeamRequest, TeamScreen } from './screen.ts';
import { askTeam, type TeamReply } from './web.ts';

/** The server does real work for each answer, so nobody asks it faster. */
const GAP_MS = 5_000;
/** After a try that failed, opening Apps doesn't ask again before this. */
const AGAIN_MS = 5 * 60_000;
/** The first question wants a yes or a no, and as little else as possible. */
const FIRST = { limit: '1' };

export type TeamHost = {
  webFor: WebFor;
  person: AskPerson;
  /** Whether the switch is on, for one account. It holds no name. */
  known: KnownAnswer<boolean>;
  /** Offline, or the person has chosen this Mac. Then nothing is asked. */
  isOffline(): boolean;
  /** The switch or the list of screens changed. */
  changed(): void;
  /** Takes the page of these screens away, if it is there. */
  leave(): void;
  open(screen: TeamScreenId): void;
  clock?: () => number;
  wait?: (ms: number) => Promise<void>;
};

type Remembered = ReturnType<TeamScreen['open']>;

/**
 * The screens for the team: whether they are turned on, which of them the
 * server allows, and what they show. All of it is only in memory, except the
 * switch. A lock, another person, a no or a request that failed ends it.
 */
export class Team {
  readonly #host: TeamHost;
  readonly #screens: readonly TeamScreen[];
  readonly #turns: InTurn;
  readonly #clock: () => number;
  readonly #wait: (ms: number) => Promise<void>;
  readonly #stopLockNews: () => void;
  #person: string | null = null;
  #allowed = new Set<TeamScreenId>();
  #remembered = new Map<TeamScreenId, Remembered>();
  #said: TeamSwitch['said'] = null;
  /** What an older round brings no longer counts. */
  #round = new AbortController();
  #looking: Promise<void> | null = null;
  #lookedAt = Number.NEGATIVE_INFINITY;
  #askedAt = Number.NEGATIVE_INFINITY;

  constructor(host: TeamHost, screens: readonly TeamScreen[]) {
    this.#host = host;
    this.#screens = screens;
    this.#clock = host.clock ?? Date.now;
    this.#wait =
      host.wait ?? ((ms) => new Promise((done) => setTimeout(done, ms)));
    this.#turns = accountTurns(
      { person: host.person, isOffline: host.isOffline },
      { most: 20, within: 60_000 }
    );
    this.#stopLockNews = onLockNews(() => {
      if (isLocked()) this.#forget();
      host.changed();
    });
  }

  /**
   * The person went offline or chose this Mac, or came back. Without the server
   * nothing of its answers stays. Coming back asks nothing by itself.
   */
  placeChanged(): void {
    if (!this.#host.isOffline()) return;
    this.#forget();
    this.#host.changed();
  }

  close(): void {
    this.#stopLockNews();
    this.#forget();
  }

  /** Null: nobody is signed in. */
  belongsTo(person: string | null): void {
    // It also deletes what an earlier account has chosen.
    this.#host.known.of(person);
    if (person === this.#person) return;
    this.#person = person;
    this.#said = null;
    this.#forget();
    this.#host.changed();
  }

  get isOn(): boolean {
    return this.#person !== null && this.#host.known.of(this.#person) === true;
  }

  get switch(): TeamSwitch {
    const signedIn = this.#person !== null;
    return { signedIn, on: this.isOn, said: this.#said };
  }

  /** False if nobody is signed in. Turning it on asks the server at once. */
  async turn(on: boolean): Promise<boolean> {
    const person = this.#person;
    if (person === null) return false;
    this.#said = null;
    if (this.isOn !== on) {
      this.#forget();
      this.#host.known.keep(person, on);
      this.#host.changed();
    }
    if (on) {
      this.#lookedAt = Number.NEGATIVE_INFINITY;
      await this.screens();
    }
    return true;
  }

  /** The screens that the server allows, asked once until something ends it. */
  async screens(): Promise<readonly TeamScreenId[]> {
    if (!this.isOn || isLocked() || this.#host.isOffline()) return [];
    if (
      !this.#looking &&
      this.#allowed.size === 0 &&
      this.#clock() - this.#lookedAt >= AGAIN_MS
    ) {
      const looking = this.#look().finally(() => {
        if (this.#looking === looking) this.#looking = null;
      });
      this.#looking = looking;
    }
    await this.#looking;
    return this.menu;
  }

  /** The same without asking for it. */
  get menu(): readonly TeamScreenId[] {
    if (!this.isOn || isLocked() || this.#host.isOffline()) return [];
    return TEAM_SCREENS.filter((id) => this.#allowed.has(id));
  }

  /** Why there is no menu: a clear no, or nobody could say. */
  get here(): TeamAnswer<readonly TeamScreenId[]> {
    if (!this.isOn) return { state: 'no' };
    const { menu } = this;
    return menu.length > 0
      ? { state: 'shown', value: menu }
      : { state: 'later' };
  }

  /** Done after the first screen. The others follow, each when it has its yes. */
  async #look(): Promise<void> {
    const round = this.#round;
    this.#lookedAt = this.#clock();
    const [first, ...others] = this.#screens;
    if (!first) return;
    const said = await this.#may(first, round);
    if (round !== this.#round) return;
    if (said === 'no') this.#refused();
    else this.#said = said === 'yes' ? null : 'later';
    this.#host.changed();
    // Whoever may not see the first one sees none of them.
    if (said === 'yes') void this.#lookOn(others, round);
  }

  async #lookOn(
    others: readonly TeamScreen[],
    round: AbortController
  ): Promise<void> {
    for (const screen of others) {
      const said = await this.#may(screen, round);
      if (round !== this.#round) return;
      if (said === 'yes') this.#host.changed();
    }
  }

  async #may(
    screen: TeamScreen,
    round: AbortController
  ): Promise<'yes' | 'no' | 'later'> {
    const reply = await this.#ask(screen, screen.first ?? FIRST, round);
    if (typeof reply !== 'object') return reply;
    if (!screen.isAnswer(reply.answer)) return 'later';
    if (round === this.#round) this.#allowed.add(screen.id);
    return 'yes';
  }

  /** What the page of this screen asked for. Null: that isn't a question. */
  async show(
    id: TeamScreenId,
    value: unknown
  ): Promise<TeamAnswer<unknown> | null> {
    const screen = this.#screens.find((one) => one.id === id);
    if (!screen) return null;
    let remembered = this.#remembered.get(id);
    if (!remembered) {
      remembered = screen.open();
      this.#remembered.set(id, remembered);
    }
    const request: TeamRequest<unknown> | null = remembered(value);
    if (!request) return null;
    if (!this.isOn) return { state: 'no' };
    const round = this.#round;
    const reply = await this.#ask(screen, request.query, round);
    if (round !== this.#round) return { state: 'later' };
    if (reply === 'no') {
      this.#refused();
      this.#host.changed();
      return { state: 'no' };
    }
    const shown = reply === 'later' ? null : request.show(reply.answer);
    if (shown === null) {
      this.#remembered.delete(id);
      return { state: 'later' };
    }
    if (!this.#allowed.has(id)) {
      this.#allowed.add(id);
      this.#host.changed();
    }
    return { state: 'shown', value: shown };
  }

  open(id: TeamScreenId): boolean {
    if (!this.menu.includes(id)) return false;
    this.#host.open(id);
    return true;
  }

  async #ask(
    screen: TeamScreen,
    query: Readonly<Record<string, string>>,
    round: AbortController
  ): Promise<TeamReply> {
    const { webFor } = this.#host;
    const isCurrent = () => !round.signal.aborted && !isLocked();
    try {
      const done = await this.#turns(isCurrent, async (person, isStill) => {
        const rest = this.#askedAt + GAP_MS - this.#clock();
        if (rest > 0) await this.#wait(Math.min(rest, GAP_MS));
        if (person !== this.#person || !this.isOn || !(await isStill()))
          return null;
        // It may wait for the sign-in, and then goes for this person only.
        const web = webFor(person, isCurrent);
        const reply = await askTeam(web, screen.id, query);
        // Counted from the end, because nobody here knows when it went.
        this.#askedAt = this.#clock();
        return reply;
      });
      return done && isCurrent() ? done.answer : 'later';
    } catch {
      return 'later';
    }
  }

  /** A clear no turns the switch off, so nothing is asked again by itself. */
  #refused(): void {
    if (this.#person !== null) this.#host.known.keep(this.#person, false);
    this.#round.abort();
    this.#round = new AbortController();
    this.#allowed.clear();
    this.#remembered.clear();
    this.#said = 'no';
  }

  /** Nothing of what was shown is left, here or in the page. */
  #forget(): void {
    this.#round.abort();
    this.#round = new AbortController();
    this.#looking = null;
    this.#lookedAt = Number.NEGATIVE_INFINITY;
    this.#allowed.clear();
    this.#remembered.clear();
    this.#host.leave();
  }
}

const no = { ok: false, why: 'not-allowed' } as const;
const screenCall = (id: TeamScreenId) => `team.${id}`;

/**
 * `labs.*` belongs to Settings, `apps.*` to the Apps page and `team.*` to the
 * page of these screens. `pages/apart.ts` holds them apart.
 */
export const teamTable = (team: Team): OwnTable => ({
  names: [
    ...['labs.team', 'labs.setTeam', 'apps.team', 'apps.openTeam'],
    ...['team.menu', ...TEAM_SCREENS.map(screenCall)],
  ],
  afterClick: ['labs.setTeam', 'apps.openTeam'],
  async run(name, value) {
    if (name === 'labs.setTeam') {
      const on = only(value, ['on'])?.on;
      if (typeof on !== 'boolean' || !(await team.turn(on))) return no;
      return { ok: true, value: team.switch };
    }
    if (name === 'apps.openTeam') {
      const screen = only(value, ['screen'])?.screen;
      return isTeamScreen(screen) && team.open(screen)
        ? { ok: true, value: null }
        : no;
    }
    const id = TEAM_SCREENS.find((one) => screenCall(one) === name);
    if (id) {
      const answer = await team.show(id, value);
      return answer ? { ok: true, value: answer } : no;
    }
    if (!only(value, [])) return no;
    if (name === 'labs.team') return { ok: true, value: team.switch };
    if (name === 'team.menu') return { ok: true, value: team.here };
    return { ok: true, value: await team.screens() };
  },
});
