import { Database } from 'bun:sqlite';
import { existsSync } from 'node:fs';
import { readSetting, type Store } from '../db/store';
import { LumenError } from '../errors';
import { NO_MODEL } from '../local-ai/catalog';
import { DAILY_LIMIT, dailyLimit } from '../mind/spending';
import { databasePath } from '../paths';
import type { SecretStore } from '../secrets/store';
import type { Catalog } from '../workspaces/catalog';
import type { KeyCopies } from './key-copies';
import { ProjectKeys } from './keys';
import { AGREED, backgroundOn, madeWhileOn, type SharedSettings } from './settings';
import { SharedSpending } from './spending';

export interface OpenedProject { shared: SharedSettings; secrets: SecretStore; close: () => void }

const chose = (db: Database) => ['ask', 'generate'].some((job) => ![null, NO_MODEL, 'sample'].includes(readSetting(db, `default.${job}.provider`)));

/** Set while nobody read yet that the first project's choices became the default without a question. */
const MADE = 'ai.main.made';

/**
 * Whose choices count in every project. The first project's do when a model was chosen in it: its folder is the data
 * folder itself. When only others have a model, nobody can tell which one is meant, so the person is asked.
 */
export class MainProject {
  constructor(private readonly root: Store, private readonly catalog: Catalog, private readonly copies: KeyCopies) {}

  /** The projects to choose from, or nothing when it is settled. */
  decide(): { id: string; name: string; workspace: string }[] {
    const { shared } = this.root;
    if (!shared || shared.settled()) return [];
    const { root } = this.catalog;
    let unavailable = false;
    const others = this.projects().filter(({ id }) => {
      if (id === root) return false;
      const choice = this.look(id, chose);
      if (choice === undefined) unavailable = true;
      return choice === true;
    });
    if (others.length && (this.catalog.firstDeleted() || !chose(this.root.db))) return others;
    // An unreadable project may hold the only choice. Leave the decision open for recovery.
    if (unavailable && (this.catalog.firstDeleted() || !chose(this.root.db))) return [];
    this.limits();
    if (this.catalog.firstDeleted()) shared.settle();
    else {
      shared.becomeDefault();
      // With one project, or without a model, nothing changed for anybody.
      if (chose(this.root.db) && this.projects().length > 1) this.root.setSetting(MADE, 'true');
    }
    return [];
  }

  /** The first project's name, until somebody read that its choices are the default now. */
  made() { return this.root.getSetting(MADE) ? this.projects().find(({ id }) => id === this.catalog.root)?.name : undefined; }
  seen() { this.root.setSetting(MADE, null); }

  /** Read without opening the project, which may still be from an older Lumen. Nothing when it cannot be read. */
  private look<T>(id: string, see: (db: Database) => T): T | undefined {
    try {
      const file = databasePath(this.catalog.folder(id));
      if (!existsSync(file)) return;
      if (id === this.catalog.root) return see(this.root.db);
      return this.catalog.readFile(file, see);
    } catch {
      return;
    }
  }
  private projects() { return this.catalog.list().workspaces.flatMap((workspace) => workspace.projects.map(({ id, name }) => ({ id, name, workspace: workspace.name }))); }

  /** The projects where background AI is off, for the page that turns it on in one of them. */
  off() { return this.projects().filter(({ id }) => this.look(id, (db) => !backgroundOn(db, this.root.db)) ?? !madeWhileOn(this.root.db, id)); }

  /** A limit somebody chose in a project is never passed because of the one for all. */
  private limits() {
    const chosen = this.projects().flatMap(({ id }) => this.look(id, (db) => readSetting(db, DAILY_LIMIT)) ?? []);
    new SharedSpending(this.root.db, () => '').begin(chosen.filter((value) => value !== 'none').map((value) => dailyLimit(value)!));
  }

  /**
   * The answer: one of those projects, or null to begin without a default. `open` gives its settings and keys. A key in
   * use there is saved for every project too, from one keychain entry to another, unless the first project keeps keys in a file.
   * The project keeps its entry for an older Lumen, and uses the one for all from now on.
   */
  async choose(id: unknown, open: (id: string) => OpenedProject, all: SecretStore) {
    if (typeof id === 'string' && !this.root.shared?.settled() && !this.look(id, () => true)) {
      throw new LumenError('workspace_missing', 404);
    }
    const choices = this.decide();
    if (!choices.length) throw new LumenError('ai_main_settled', 409);
    const root = this.root.shared!;
    const before = root.kept();
    if (id === null) {
      this.limits();
      root.settle();
      return this.keep(async () => root.restore(before));
    }
    if (!choices.some((item) => item.id === id)) throw new LumenError('workspace_missing', 404);
    const { shared, secrets, close } = open(id as string);
    try {
      const own = shared.kept();
      const copied: { name: string; key: string }[] = [];
      if (all.backend === 'keychain') {
        for (const { name } of secrets.definitions) {
          if (secrets.backend !== 'keychain' || await all.has(name) || !await secrets.has(name)) continue;
          // Read as it is stored: copying a key is no use of it, so background work is not allowed to use it by this.
          const key = secrets.inUse(name);
          const value = key && await secrets.getStored(key);
          if (!value || !key) continue;
          // What the person ended for background work stays ended for the copy. Written down first: a copy without it would be skipped the next time.
          if (secrets.background.state(key) === 'withdrawn') all.background.withdraw(name);
          await all.set(name, value);
          this.copies.note(name, id as string, key);
          copied.push({ name, key });
        }
      }
      this.limits();
      shared.becomeDefault();
      const keys = new ProjectKeys({ getSetting: (key) => shared.get(key), setSetting: (key, value) => shared.set(key, value), staysHere: shared.staysHere, defaultsSettled: true }, secrets, all);
      for (const { name } of copied) keys.setOwn(name, false);
      const since = JSON.stringify(shared.kept());
      this.keep(async (asked) => {
        // Only the copy that the choice made goes. The one in the project was there before.
        const same: typeof copied = [];
        for (const copy of copied) if (await this.copies.same(copy.name)) same.push(copy);
        const now = this.state();
        const again = open(id as string);
        try {
          // What the person chose in the project since then stays, above all that it stays on this computer or reads nothing in the background.
          if (JSON.stringify(again.shared.kept()) !== since) throw new LumenError('ai_main_project_changed', 409);
          if (now !== asked) throw new LumenError('ai_main_changed', 409);
          root.restore(before);
          again.shared.restore(own);
        } finally { again.close(); }
        for (const { name, key } of same) {
          // Known as a copy until it is gone, also when the keychain does not let it go now.
          this.copies.note(name, id as string, key);
          await all.delete(name);
          this.copies.forget(name);
        }
      });
    } finally {
      close();
    }
  }

  private undoing?: { run: (since: string) => Promise<void>; since: string };
  /** Without the yes: it is written when the project is opened, which changes nothing, and an Undo leaves none behind. */
  private state() { return JSON.stringify(this.root.shared!.kept().filter(([key]) => key !== AGREED)); }
  private keep(run: (since: string) => Promise<void>) { this.undoing = { run, since: this.state() }; }

  /** Takes the last answer back, as long as nothing was changed since, in the default or in the project it came from. Then the question is asked again. */
  async undo() {
    const { undoing } = this;
    this.undoing = undefined;
    if (!undoing || undoing.since !== this.state()) throw new LumenError('ai_main_changed', 409);
    try { await undoing.run(undoing.since); } finally { this.root.shared!.tell(); }
  }
}
