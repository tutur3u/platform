import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  type Action,
  change,
  emptyBook,
  localDay,
  type Snapshot,
} from '../../shared/habits.ts';
import { checkedLayout, forHome } from '../../shared/habit-home.ts';
import type { OwnAnswer } from '../../shared/own-calls.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import { isThere, writeWhole } from '../this-mac/disk.ts';
import type { Keychain } from '../this-mac/keys.ts';

type Account = {
  person(): string | null | undefined;
  actor(): string | undefined;
  readonly accounts?: number;
};
const failed: OwnAnswer = { ok: false, why: 'failed' };
const sizeLimit = 16 * 1024 * 1024;

/** No renderer-supplied account, file name, clock or replacement document. */
export function habitsTable(
  folder: string,
  keychain: Keychain,
  account: Account,
  homeOn = () => false
): OwnTable {
  let tail = Promise.resolve();
  return {
    names: [
      'habits.read',
      'habits.change',
      'home.cards',
      'home.arrange',
      'home.log',
    ],
    afterClick: ['habits.change', 'home.arrange', 'home.log'],
    run(name, value, current) {
      const allowed = () => !name.startsWith('home.') || homeOn();
      if (!allowed()) return failed;
      const person = account.person();
      const actor = account.actor();
      const generation = account.accounts ?? 0;
      if (person === undefined || !actor) return failed;
      const valid = () =>
        allowed() &&
        current() &&
        account.actor() === actor &&
        account.person() === person &&
        (account.accounts ?? 0) === generation;
      const owner = createHash('sha256')
        .update(JSON.stringify(person))
        .digest('hex');
      const path = join(folder, 'habits-' + owner);
      async function run(): Promise<OwnAnswer> {
        if (
          !valid() ||
          !value ||
          typeof value !== 'object' ||
          Array.isArray(value)
        )
          return failed;
        let state: Snapshot = { book: emptyBook(), revision: 'new' };
        if (isThere(path)) {
          if (statSync(path).size > sizeLimit) return failed;
          const { result } = await keychain.decryptStringAsync(
            readFileSync(path)
          );
          if (!valid()) return failed;
          const stored = JSON.parse(result);
          if (stored.version !== 1 || stored.owner !== owner) return failed;
          state = stored.state;
        }
        // Even the first edit belongs to the account that opened the page.
        const prefix = actor + '/' + generation + '/';
        const revision = prefix + state.revision;
        const now = new Date();
        const show = (book: Snapshot['book']) =>
          name.startsWith('home.') ? forHome(book, localDay(now)) : book;
        if (
          (name === 'habits.read' || name === 'home.cards') &&
          !Object.keys(value).length
        ) {
          return { ok: true, value: { book: show(state.book), revision } };
        }
        if (
          !['habits.change', 'home.arrange', 'home.log'].includes(name) ||
          !('revision' in value) ||
          !('action' in value)
        )
          return failed;
        if (value.revision !== revision) return { ok: false, why: 'changed' };
        const action = value.action as Action;
        if (name === 'home.log') {
          if (action.type === 'create' || action.type === 'rewards')
            return failed;
          if ('habit' in action) {
            if (action.habit !== 'water' && action.habit !== 'focus')
              return failed;
            if (action.day !== localDay(now)) return failed;
          } else if (!['start', 'stop', 'cancel'].includes(action.type))
            return failed;
        }
        const next = {
          book:
            name === 'home.arrange'
              ? { ...state.book, layout: checkedLayout(value.action) }
              : change(state.book, action, now, randomUUID()),
          revision: randomUUID(),
        };
        const sealed = await keychain.encryptStringAsync(
          JSON.stringify({ version: 1, owner, state: next })
        );
        if (!valid()) return failed;
        if (sealed.length > sizeLimit) return { ok: false, why: 'full' };
        writeWhole(path, sealed);
        return {
          ok: true,
          value: { book: show(next.book), revision: prefix + next.revision },
        };
      }
      const answer = tail.then(run).catch(() => failed);
      tail = answer.then(() => {});
      return answer;
    },
  };
}
