import type { Folder, Folders } from './folders.ts';
import { NoAnswer, OtherProtocol, PROTOCOL, SignInAgain } from './protocol.ts';
import { Workspace, type WorkspaceOptions } from './workspace.ts';

export type Connection =
  | 'online'
  | 'offline'
  /** The sign-in is over, or it is of another account now. */
  | 'sign-in'
  /** Another app is newer than this one. It sends nothing until its update. */
  | 'update';

/** Why a sign-out has not happened. Nothing was removed. */
export type Left =
  | { is: 'done' }
  | { is: 'unsent'; connection: Connection; waiting: number; choices: number };

export type AccountOptions = Omit<WorkspaceOptions, 'wrote'> & {
  account: string;
  /** Soon, but not for each letter that somebody types. */
  soon(): void;
};

/** Everything one signed-in account has on this computer. */
export class Account {
  readonly id: string;
  readonly #options: AccountOptions;
  readonly #open = new Map<string, Workspace>();
  /** On the disk, and closed to this app now. */
  readonly #stuck = new Set<string>();
  /** Listed by the server, and not whole on this computer yet. */
  #listed: { id: string; name: string }[] = [];
  #connection: Connection = 'offline';
  #isSyncing = false;
  #isClosed = false;
  /** One thing at a time, so a sign-out never meets a sync halfway. */
  #turn: Promise<unknown> = Promise.resolve();
  #running: Promise<void> | null = null;

  constructor(options: AccountOptions) {
    this.id = options.account;
    this.#options = options;
  }

  get connection(): Connection {
    return this.#connection;
  }
  get isSyncing(): boolean {
    return this.#isSyncing;
  }

  workspaces(): Workspace[] {
    return [...this.#open.values()];
  }
  workspace(id: string): Workspace | null {
    return this.#open.get(id) ?? null;
  }
  /** With those that are still on their way. */
  names(): { id: string; name: string; isReady: boolean }[] {
    const all = new Map(this.#listed.map((one) => [one.id, one.name]));
    for (const { folder } of this.#open.values())
      if (!all.has(folder.workspace)) all.set(folder.workspace, folder.name);
    return [...all].map(([id, name]) => ({
      ...{ id, name },
      isReady: this.#open.get(id)?.store != null,
    }));
  }

  /** What is on the disk, without a connection. */
  start(): Promise<void> {
    return this.#next(async () => {
      const folders = await this.#options.folders.all();
      for (const folder of folders) {
        if (folder.account !== this.id) continue;
        try {
          await this.#add(folder);
        } catch {
          // It stays as it is, and nobody can sign out over it.
          this.#stuck.add(folder.workspace);
          console.warn('[synced] A workspace can’t be opened now');
        }
      }
      this.#options.changed();
    });
  }

  async #add(folder: Folder): Promise<Workspace> {
    const known = this.#open.get(folder.workspace);
    if (known) return known;
    const { soon: wrote, ...options } = this.#options;
    const made = await Workspace.open(folder, { ...options, wrote });
    if (made.isOver) await made.forget();
    this.#open.set(folder.workspace, made);
    this.#stuck.delete(folder.workspace);
    return made;
  }

  /** Whoever asks while it runs waits for the same one. */
  sync(): Promise<void> {
    this.#running ??= this.#next(() => this.#sync()).finally(() => {
      this.#running = null;
    });
    return this.#running;
  }

  /** Throws nothing: what went wrong is in the state. */
  async #sync(): Promise<void> {
    if (this.#isClosed) return;
    const before = this.#connection;
    this.#isSyncing = true;
    try {
      const { remote, folders, account } = this.#options;
      const hello = await remote.hello();
      // Before anything else in the answer is believed.
      const { from, to } = hello.protocol;
      if (!(from <= PROTOCOL && PROTOCOL <= to)) throw new OtherProtocol();
      if (hello.account !== account) throw new SignInAgain();
      this.#listed = hello.workspaces;
      const all = new Map(
        [...this.#open.keys()].map((id) => [
          id,
          undefined as number | undefined,
        ])
      );
      for (const one of hello.workspaces) all.set(one.id, one.revision);
      let failure: unknown = null;
      for (const [id, revision] of all) {
        try {
          const listed = hello.workspaces.find((one) => one.id === id);
          const known =
            this.#open.get(id) ??
            (await this.#add(
              await folders.for({
                account,
                workspace: id,
                name: listed?.name ?? '',
              })
            ));
          await known.sync(hello.time, revision);
          // Nothing of a workspace that was taken away has to stay.
          if (!listed && !known.isReady && known.isSent()) {
            known.close();
            this.#open.delete(id);
            folders.removeWhole(known.folder.folder);
          }
        } catch (error) {
          // The others are not to blame.
          failure ??= error;
          if (this.#open.get(id)?.isClosed) {
            this.#open.delete(id);
            this.#stuck.add(id);
          }
          if (error instanceof SignInAgain) break;
        }
      }
      if (failure) throw failure;
      this.#connection = 'online';
    } catch (error) {
      this.#failed(error);
    } finally {
      this.#isSyncing = false;
      if (before !== this.#connection) this.#options.changed();
    }
  }

  #failed(error: unknown): void {
    if (error instanceof OtherProtocol) this.#connection = 'update';
    else if (error instanceof SignInAgain) {
      this.#connection = 'sign-in';
      for (const one of this.#open.values()) one.lock();
    } else {
      this.#connection = 'offline';
      if (!(error instanceof NoAnswer))
        console.warn('[synced] A sync did not end', (error as Error)?.name);
    }
  }

  /**
   * Sends all there is, asks the server whether it has it, and only then
   * removes what this account has here. Otherwise nothing is removed, and the
   * person can go on as before.
   */
  signOut(): Promise<Left> {
    return this.#next(async () => {
      for (const one of this.#open.values()) one.leave();
      await this.#sync();
      const all = [...this.#open.values()];
      const isDone =
        this.#connection === 'online' &&
        this.#stuck.size === 0 &&
        all.every((one) => one.isSent());
      if (!isDone) {
        for (const one of all) one.stay();
        this.#options.changed();
        return {
          is: 'unsent',
          connection: this.#connection,
          waiting: all.reduce((sum, one) => sum + one.waiting().length, 0),
          choices: all.reduce((sum, one) => sum + one.problems().length, 0),
        };
      }
      this.#isClosed = true;
      for (const one of all) one.close();
      this.#open.clear();
      for (const { folder } of all)
        this.#options.folders.removeWhole(folder.folder);
      return { is: 'done' };
    });
  }

  /** The app closes, or the sign-in ended elsewhere. All of it stays. */
  close(): void {
    this.#isClosed = true;
    for (const one of this.#open.values()) one.close();
    this.#open.clear();
  }

  #next<T>(run: () => Promise<T>): Promise<T> {
    const turn = this.#turn.then(run);
    this.#turn = turn.catch(() => {});
    return turn;
  }
}
