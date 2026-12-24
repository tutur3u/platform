import type { Database } from 'bun:sqlite';
import { randomUUID } from 'node:crypto';
import { isLoopbackBaseURL, NO_MODEL } from '../local-ai/catalog';

/**
 * Settings that are chosen once and count in every project. They are kept in the database of the data folder itself, so
 * they move with it, under names of their own. An older Lumen does not know these and reads each project's own rows.
 */
const GROUPS = {
  models: (key: string) => /^default\.(?:generate|ask|suggest|connect)\.(?:provider|model)$/.test(key) || key.startsWith('local.'),
  index: (key: string) => ['embeddings.provider', 'embeddings.model', 'embeddings.builtin.consent'].includes(key),
  background: (key: string) => ['mind.ai', 'mind.aiDaily', 'mind.aiDailyUsd'].includes(key),
  budget: (key: string) => key === 'budget.monthly' || key === 'budget.currency',
};
/** Where to look for them, as the table also holds one row for many records. */
const WHERE = { models: ['default.', 'local.'], index: ['embeddings.'], background: ['mind.ai'], budget: ['budget.'] };
export type SharedGroup = keyof typeof GROUPS;
export const SHARED_GROUPS = Object.keys(GROUPS) as SharedGroup[];
const groupOf = (key: string) => SHARED_GROUPS.find((group) => GROUPS[group](key));

/** Set once it is settled whose choices became the default, to a value of its own each time. Until then every project has only its own. */
const SETTLED = 'ai.main';
/** In a project: the default it has been compared with, and whether the default was made of its choices. */
const SEEN = 'ai.main.seen';
const SOURCE = 'ai.main.source';
/** In a project: 'own', or 'default' and the values it had when it began to follow the default. */
const SCOPE = 'ai.scope.';
/** The default. It belongs to no project, so nothing that happens to one touches it. */
const APART = 'ai.default.';
/** Which time background AI was turned on in the default, and in a project the time it was turned on there too. One that was there before keeps it off until then. */
const ON = 'ai.on';
const ON_HERE = 'ai.on.here';
const AI = 'mind.ai';
/** For a project that was made but not opened yet: whether background AI was on at that time. */
const MADE = 'ai.on.new.';
/** Nothing of this project goes to another computer. */
const HERE = 'ai.here';
/** In a project that stays here: a person let programs connected through MCP use it. Not one of the `ai.` rows, which taking back a choice of default puts back. */
const PROGRAMS = 'programs.here';
/** The providers, each with its place, that a person let read in the background under the default. */
export const AGREED = 'ai.agreed';
/** The providers, each with its place, that this project's page named before they read anything in the background. */
export const TOLD = 'mind.told';
/** Set once this project stayed here: a server elsewhere that kept its index gets no records again before a person starts that anew. */
export const INDEX_ENDED = 'ai.index.ended';
/** Models read here before, and none may go on without a new yes. */
export const ENDED = '[""]';
const LOCAL = ['ollama', 'lmstudio', NO_MODEL];
const JOB = /^default\.(\w+)\./;

type Rows = [key: string, value: string][];
const read = (db: Database, key: string) => (db.query('SELECT value FROM meta WHERE key = ?').get(`setting.${key}`) as { value: string } | null)?.value ?? null;
const write = (db: Database, key: string, value: string | null) => {
  if (value === null) db.query('DELETE FROM meta WHERE key = ?').run(`setting.${key}`);
  else db.query('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(`setting.${key}`, value);
};
/** The rows of a group, whose names begin with `prefix`. */
const rowsOf = (db: Database, group: SharedGroup, prefix = ''): Rows =>
  WHERE[group].flatMap((start) => db.query('SELECT substr(key, ?) AS key, value FROM meta WHERE key GLOB ? ORDER BY key')
    .all(`setting.${prefix}`.length + 1, `setting.${prefix}${start}*`) as { key: string; value: string }[])
    .filter(({ key }) => GROUPS[group](key)).map(({ key, value }) => [key, value]);
const isCloudIndex = (provider: string | null) => provider !== null && !['off', 'builtin', 'ollama', 'lmstudio'].includes(provider);

/** Whom a kept yes is for. One that cannot be read is none. */
export function readersIn(saved: string | null): Set<string> {
  try { return new Set(JSON.parse(saved ?? '[]') as string[]); } catch { return new Set(); }
}

const equal = (a: Rows, b: Rows) => a.length === b.length && a.every(([key, value]) => b.some((row) => row[0] === key && row[1] === value));
const following = (rows: Rows) => `default:${JSON.stringify(rows)}`;
/** What makes a project one with choices of its own in a group. */
const CHOSEN = { models: (key: string) => JOB.test(key), index: (key: string) => key === 'embeddings.provider' || key === 'embeddings.model' };

/** Called when a project is made, which can be long before it is opened for the first time. */
export function projectMade(root: Database, id: string) {
  if (read(root, APART + AI) === 'true') write(root, MADE + id, read(root, ON));
}
/** Whether background AI was on when a project was made that nobody opened yet, and never off since. */
export const madeWhileOn = (root: Database, id: string) => read(root, APART + AI) === 'true' && read(root, MADE + id) === read(root, ON);

/** Whether background AI is on in a project, read without opening it. */
export function backgroundOn(own: Database, root: Database) {
  const mark = read(own, `${SCOPE}background`);
  if (read(root, SETTLED) === null || mark === null || mark === 'own' || read(own, SEEN) !== read(root, SETTLED)) return read(own, AI) === 'true';
  return read(root, APART + AI) === 'true' && read(own, ON_HERE) === read(root, ON);
}

/** What a project uses: its own value, or the default. One per open project. The first project's database also holds the default, apart from its own values. */
export class SharedSettings {
  /** Hears that a default it follows was changed in another project. */
  changed?: (group: SharedGroup) => void;
  /** Hears that nothing of this project may leave this computer any more, so what is being sent has to end. */
  hereNow?: () => void;
  readonly first: boolean;
  private readonly open: Set<SharedSettings>;

  /** `fresh` is the ID of a project that is opened for the first time, so there is nothing in it that a default could change. */
  constructor(private readonly own: Database, private readonly root: Database = own, beside?: SharedSettings, fresh?: string) {
    this.first = own === root;
    this.open = beside?.open ?? new Set();
    this.open.add(this);
    if (fresh) this.together(() => {
      for (const group of SHARED_GROUPS) write(own, SCOPE + group, following([]));
      if (madeWhileOn(root, fresh)) this.join();
      write(root, MADE + fresh, null);
    });
    this.adopt();
  }

  close() { this.open.delete(this); }

  /** The database that holds what counts in every project. */
  get everywhere() { return this.root; }

  settled() { return read(this.root, SETTLED) !== null; }
  /** From now on there is a default. The projects that are open compare themselves with it at once, and any other when it is opened. */
  settle() {
    if (this.settled()) return;
    write(this.root, SETTLED, randomUUID());
    this.compare();
  }
  private compare() {
    for (const project of this.open) project.adopt();
    this.tell();
  }

  /** Whether the project has values of its own for this group. */
  isOwn(group: SharedGroup) {
    if (!this.settled()) return true;
    const mark = read(this.own, SCOPE + group);
    if (mark === 'own') return true;
    const rows = rowsOf(this.own, group);
    // Values that came since, from an older Lumen, are the newer choice.
    return rows.length > 0 && mark !== following(rows);
  }

  /** Where the values that count here are kept. */
  holder(key: string) {
    const group = groupOf(key);
    return !group || this.isOwn(group) ? this.own : this.root;
  }

  get(key: string): string | null {
    const group = groupOf(key);
    if (!group) return read(this.own, key);
    const value = this.isOwn(group) ? read(this.own, key) : this.default(group).find(([name]) => name === key)?.[1] ?? null;
    return group === 'models' && this.staysHere ? this.here(key, value) : value;
  }

  set(key: string, value: string | null) {
    const group = groupOf(key);
    // Agreed to in one project, a search model on the internet never becomes the default, whichever way it is saved.
    if (group === 'index' && key === 'embeddings.provider' && isCloudIndex(value)) this.keepOwn(group);
    if (!group || this.isOwn(group)) return write(this.own, key, value);
    // Off here already, it is not turned off where it is on.
    if (key === AI && value !== 'true' && !this.joined) return;
    this.together(() => {
      if (key === AI && value === 'true') {
        if (read(this.root, APART + AI) !== 'true') write(this.root, ON, randomUUID());
        this.join();
      }
      write(this.root, APART + key, value);
      for (const project of this.open) project.follow(group, project !== this);
    });
  }

  /** Background AI is on here too, as long as it stays on in the default. */
  private join() { write(this.own, ON_HERE, read(this.root, ON)); }
  private get joined() { const on = read(this.own, ON_HERE); return on !== null && on === read(this.root, ON); }

  /** Changes that belong together, in both databases. */
  together<T>(run: () => T): T {
    return this.first ? this.own.transaction(run)() : this.root.transaction(() => this.own.transaction(run)())();
  }

  /** From now on the project has its own values, which begin as what it used until now. */
  keepOwn(group: SharedGroup) {
    this.together(() => {
      if (!this.isOwn(group)) this.replace(group, this.default(group));
      write(this.own, SCOPE + group, 'own');
    });
  }

  /** Back to the default. The project's own values go, so no older Lumen goes on with them either. */
  useDefault(group: SharedGroup) {
    if (!this.settled()) return;
    this.together(() => {
      // Where background AI was on, it stays on.
      if (group === 'background' && this.get(AI) === 'true' && read(this.root, APART + AI) === 'true') this.join();
      this.replace(group, []);
      write(this.own, SCOPE + group, following([]));
      this.follow(group, false);
    });
    this.changed?.(group);
  }

  private replace(group: SharedGroup, rows: Rows) {
    for (const [key] of rowsOf(this.own, group)) write(this.own, key, null);
    for (const [key, value] of rows) write(this.own, key, value);
  }

  /** Whether the default says both which model reads in the background and that one may. */
  get followsReaders() { return !this.isOwn('models') && !this.isOwn('background'); }
  get agreed() { return readersIn(read(this.root, AGREED)); }
  set agreed(readers: Set<string>) { write(this.root, AGREED, JSON.stringify([...readers])); }
  /** Whether the default was made of the choices of this project, so that an earlier yes given here is one to the default. */
  get source() { return this.settled() && read(this.own, SOURCE) === read(this.root, SETTLED); }

  get staysHere() { return read(this.own, HERE) === 'true'; }
  /** Whether programs connected through MCP may use this project. Read anew each time, as the program runs in a process of its own. */
  get programsMay() { return !this.staysHere || read(this.own, PROGRAMS) === 'true'; }
  /** The yes is for a project that stays here now. It ends when that is turned on or off. */
  letPrograms(on: boolean) { write(this.own, PROGRAMS, on && this.staysHere ? 'true' : null); }

  /** It then has its own choices: one made for a project that stays here says nothing about the others. */
  stayHere(on: boolean) {
    this.together(() => {
      if (on) {
        for (const group of ['models', 'index'] as const) this.keepOwn(group);
        for (const [key, value] of rowsOf(this.own, 'models')) {
          const job = JOB.exec(key)?.[1];
          if (job && key.endsWith('.provider') && !LOCAL.includes(value)) for (const part of ['provider', 'model']) write(this.own, `default.${job}.${part}`, null);
        }
      }
      if (on && readersIn(read(this.own, TOLD)).size) write(this.own, TOLD, ENDED);
      if (on || this.staysHere) write(this.own, INDEX_ENDED, 'true');
      write(this.own, HERE, on ? 'true' : null);
      write(this.own, PROGRAMS, null);
    });
    if (on) this.hereNow?.();
    this.changed?.('models');
  }

  /** Copies the choices of this project into the default, once. The project and every other one keep what they have. */
  becomeDefault() {
    if (this.settled()) return;
    const main = randomUUID();
    this.root.transaction(() => {
      for (const group of SHARED_GROUPS) {
        const rows = rowsOf(this.own, group);
        // Sending every record to a service on the internet is agreed to in each project, never through the default.
        if (group === 'index' && isCloudIndex(rows.find(([key]) => key === 'embeddings.provider')?.[1] ?? null)) continue;
        // "No limit" is chosen by hand wherever it counts.
        for (const [key, value] of rows) if (key !== 'mind.aiDailyUsd' || value !== 'none') write(this.root, APART + key, value);
      }
      if (read(this.own, AI) === 'true') write(this.root, ON, main);
      write(this.root, AGREED, read(this.own, TOLD) ?? '[]');
      write(this.own, SOURCE, main);
      write(this.root, SETTLED, main);
    })();
    // It follows what is now the default, also where an answer that was taken back had left it with its own.
    if (!this.staysHere) for (const group of SHARED_GROUPS) write(this.own, SCOPE + group, null);
    this.compare();
  }

  /** The default as it counts here: background AI only where somebody turned it on. */
  private default(group: SharedGroup): Rows {
    const rows = rowsOf(this.root, group, APART);
    if (group === 'index' && rows.some(([key, value]) => key === 'embeddings.provider' && isCloudIndex(value))) return rows.filter(([key]) => key === 'embeddings.builtin.consent');
    return group === 'background' && !this.joined ? rows.map(([key, value]) => [key, key === AI ? 'false' : value]) : rows;
  }

  /** In a project that stays on this computer, only a model on it can be chosen, and its servers have no other address. */
  private here(key: string, value: string | null) {
    if (key.endsWith('.baseURL')) return value && isLoopbackBaseURL(value) ? value : null;
    const job = JOB.exec(key)?.[1];
    if (!job) return value;
    const name = `default.${job}.provider`;
    const provider = this.isOwn('models') ? read(this.own, name) : this.default('models').find(([row]) => row === name)?.[1];
    return provider && LOCAL.includes(provider) ? value : null;
  }

  /** Once for a project from before the default. It follows only where that changes nothing in it, and keeps the rest as its own. */
  private adopt() {
    if (!this.settled()) return;
    const main = read(this.root, SETTLED);
    this.together(() => {
      if (read(this.own, SEEN) !== main) for (const group of SHARED_GROUPS) {
        const [mark, rows] = [read(this.own, SCOPE + group), rowsOf(this.own, group)];
        if (mark === 'own' || (mark === following([]) && !rows.length)) continue;
        const follows = this.same(group, rows);
        write(this.own, SCOPE + group, follows ? following(rows) : 'own');
        if (follows && group === 'background' && rows.some(([key, value]) => key === AI && value === 'true')) this.join();
      }
      write(this.own, SEEN, main);
      for (const group of SHARED_GROUPS) this.follow(group, false);
    });
  }

  /** Whether following the default changes nothing that the project already does or may do. */
  private same(group: SharedGroup, rows: Rows) {
    const all = rowsOf(this.root, group, APART);
    if (group === 'background') {
      const limits = (list: Rows) => list.filter(([key]) => key !== AI);
      const on = (list: Rows) => list.some(([key, value]) => key === AI && value === 'true');
      // Off here, it stays off: the default turns it on nowhere.
      return equal(limits(rows), limits(all)) && (!on(rows) || on(all));
    }
    if (group === 'budget' || rows.some(([key]) => CHOSEN[group](key))) return equal(rows, all);
    // Without a choice so far it takes the default, unless requests it makes by hand would then go to another computer.
    return group === 'models' ? !rows.length && !all.some(([key]) => key.endsWith('.baseURL'))
      : all.every(([key, value]) => key !== 'embeddings.provider' || value === 'builtin');
  }

  /**
   * Values from before the project followed the default stay for an older Lumen, but only while they are still the same.
   * The first project always has them: an older Lumen reads its rows for the whole data folder.
   */
  private follow(group: SharedGroup, tell: boolean) {
    if (this.isOwn(group)) return;
    const [rows, now] = [rowsOf(this.own, group), this.default(group)];
    if (!equal(rows, now) && (this.first || rows.length)) {
      this.replace(group, this.first ? now : []);
      write(this.own, SCOPE + group, following(rowsOf(this.own, group)));
    }
    if (tell) this.changed?.(group);
  }

  /** Everything kept about the default here, to put back with `restore`. What was spent since stays counted. */
  kept(): Rows {
    const rows = this.own.query("SELECT substr(key, 9) AS key, value FROM meta WHERE key LIKE 'setting.%' ORDER BY key").all() as { key: string; value: string }[];
    return rows.filter(({ key }) => (key.startsWith('ai.') && key !== 'ai.everywhere.spent' && !key.startsWith(MADE)) || groupOf(key)).map(({ key, value }) => [key, value]);
  }
  restore(rows: Rows) {
    this.own.transaction(() => {
      for (const [key] of this.kept()) write(this.own, key, null);
      for (const [key, value] of rows) write(this.own, key, value);
      if (!this.staysHere) write(this.own, PROGRAMS, null);
    })();
  }
  /** Tells every open project that what counts may have changed. */
  tell() {
    for (const project of this.open) {
      if (project.staysHere) project.hereNow?.();
      for (const group of SHARED_GROUPS) project.changed?.(group);
    }
  }
}
