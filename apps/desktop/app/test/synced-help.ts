import { join } from 'node:path';
import type { TestContext } from 'node:test';
import {
  type Person,
  TEAM,
  TestServer,
  Refusal,
} from '../src/main/dev/test-server.ts';
import { Account } from '../src/main/synced/account.ts';
import {
  readHello,
  readIds,
  readOutcome,
  readPart,
} from '../src/main/synced/answers.ts';
import { Folders } from '../src/main/synced/folders.ts';
import {
  NoAccess,
  NoAnswer,
  OtherProtocol,
  type Remote,
  SignInAgain,
} from '../src/main/synced/protocol.ts';
import type { Keep } from '../src/main/synced/outbox.ts';
import type { SyncedStore } from '../src/main/synced/store.ts';
import type { Problem } from '../src/main/synced/workspace.ts';
import { fakeKeychain, NAMES, temporary } from './this-mac-help.ts';

export const START = new Date(2026, 11, 29, 9).getTime();

/** The simulated server, and as many installed apps as a test needs. */
export function aWorld(t: TestContext, file: string | null = null) {
  const clock = { now: START };
  const server = new TestServer(file, () => clock.now);
  const app = async (
    person: Person = 'an',
    root = join(temporary(t), 'Synced'),
    chain = fakeKeychain()
  ) => {
    const { token, account: id } = server.signIn(person);
    const line = {
      isOff: false,
      /** The server hears it, and the answer gets lost. */
      losesAnswer: false,
      /** Runs once, just before a question of this name goes out. */
      before: null as null | [name: string, run: () => void],
      asked: [] as string[],
    };
    const call = async (name: string, given: object): Promise<unknown> => {
      await Promise.resolve();
      if (line.isOff) throw new NoAnswer();
      line.asked.push(name);
      if (line.before?.[0] === name) {
        const [, run] = line.before;
        line.before = null;
        run();
      }
      let value: unknown;
      try {
        value = JSON.parse(
          JSON.stringify(
            server.answer(name, token, JSON.parse(JSON.stringify(given)), id)
          )
        );
      } catch (error) {
        if (!(error instanceof Refusal)) throw new NoAnswer(String(error));
        if (error.status === 401) throw new SignInAgain();
        if (error.status === 403) throw new NoAccess();
        if (error.status === 426) throw new OtherProtocol();
        throw new NoAnswer();
      }
      if (line.losesAnswer && name === 'send') throw new NoAnswer();
      return value;
    };
    const remote: Remote = {
      hello: async () => readHello(await call('hello', {})),
      read: async (workspace, from) =>
        readPart(await call('read', { workspace, from })),
      send: async (workspace, change) =>
        readOutcome(await call('send', { workspace, change })),
      receipts: async (workspace, ids) =>
        readIds(await call('receipts', { workspace, ids })),
    };
    const make = (account = id) => {
      const made = new Account({
        ...{ account, remote, names: NAMES },
        now: () => new Date(clock.now),
        folders: new Folders(root, chain.keychain),
        soon() {},
        changed() {},
      });
      t.after(() => made.close());
      return made;
    };
    const one = {
      ...{ line, root, chain, token, id, make },
      account: make(),
      /** The team's store, which has to be open. */
      get store(): SyncedStore {
        const store = one.account.workspace(TEAM)?.store;
        if (!store) throw new Error('It is not open');
        return store;
      },
      tasks: () =>
        one.store
          .all('task')
          .map(({ name }) => name)
          .sort(),
      task(name: string) {
        const found = one.store.all('task').find((task) => task.name === name);
        if (!found) throw new Error(`No task ${name}`);
        return found;
      },
      add(name: string) {
        return one.store.add('task', {
          ...{ name, description: '', list: one.store.lists()[0]?.id },
          ...{ priority: null, start: null, end: null, completed: null },
        });
      },
      sync: () => one.account.sync(),
      problems: () => one.account.workspace(TEAM)?.problems() ?? [],
      waiting: () => one.account.workspace(TEAM)?.waiting() ?? [],
      /** About a problem as it was shown. */
      choose: (shown: Problem | undefined, keep: Keep) =>
        one.account
          .workspace(TEAM)
          ?.choose(shown?.id ?? '', keep, shown?.version ?? ''),
      /** Quit and open again. */
      async restart() {
        one.account.close();
        one.account = make();
        await one.account.start();
      },
    };
    await one.account.start();
    return one;
  };
  return { clock, server, app };
}
