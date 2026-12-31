import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  type Action,
  type Book,
  change,
  changesOnly,
  emptyBook,
  localDay,
  type Snapshot,
} from '../../shared/habits.ts';
import { fromFile, toFile } from '../../shared/habit-file.ts';
import { isArchived } from '../../shared/habit-plan.ts';
import { forHome, onHome } from '../../shared/habit-home.ts';
import { defaults, type Layout, readLayout } from '../../shared/home-layout.ts';
import type { AppWindow } from '../app-window.ts';
import type { OpenHome } from '../home/layout.ts';
import type { OwnAnswer } from '../../shared/own-calls.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import { isThere, readWithin, writeWhole } from '../this-mac/disk.ts';
import type { Keychain } from '../this-mac/keys.ts';
import { stopLinked, type TrackerHost } from './pomodoro.ts';
import { trackerCommands, type Watch } from './tracker-commands.ts';
import { trackerFile } from './tracker-file.ts';

type Account = {
  person(): string | null | undefined;
  actor(): string | undefined;
  readonly accounts?: number;
};
/** Where the apps open. A place of null: nobody can tell at the moment. */
export type PlaceInWindow = Pick<AppWindow, 'place' | 'choosePlace'>;
const failed: OwnAnswer = { ok: false, why: 'failed' };
const sizeLimit = 16 * 1024 * 1024;
class Full extends Error {}
/** Whether Focus can take time now. Else a linked block waits for it. */
const canLink = (book: Book) =>
  book.habits.some(
    (habit) => habit.id === 'focus' && !habit.damaged && !isArchived(habit)
  );
/** Home logs and times. Everything else about a habit is changed in Habits. */
const FROM_HOME: ReadonlySet<Action['type']> = new Set([
  'add',
  'set',
  'undo',
  'start',
  'stop',
  'cancel',
]);

/** What has to wait for a finished block that cannot be saved yet. */
const isFocusTime = (action: Action) =>
  ['start', 'stop', 'cancel'].includes(action?.type) ||
  (['add', 'set', 'undo'].includes(action?.type) &&
    'habit' in action &&
    action.habit === 'focus');

const ownerOf = (person: string | null) =>
  createHash('sha256').update(JSON.stringify(person)).digest('hex');

/** Somebody kept habits or time here without an account. Nothing is opened. */
export const hasLocalHabits = (folder: string): boolean =>
  ['habits-', 'pomodoro-'].some((kind) =>
    existsSync(join(folder, kind + ownerOf(null)))
  );

/** Only the old layout, never the personal records. Do not change the old file. */
export async function earlierLayout(
  folder: string,
  keys: Keychain,
  person: string
) {
  const owner = ownerOf(person);
  const path = join(folder, 'habits-' + owner);
  if (!isThere(path)) return defaults();
  const bytes = readWithin(path, sizeLimit);
  if (!bytes) throw new Error('Unreadable preferences');
  const stored = JSON.parse((await keys.decryptStringAsync(bytes)).result);
  if (stored.version !== 1 || stored.owner !== owner)
    throw new Error('Unknown preferences');
  const previous = stored.state.book.layout;
  return previous === undefined ? defaults() : readLayout(previous);
}

/** No renderer-supplied account, file name, clock or replacement document. */
export function habitsTable(
  folder: string,
  keychain: Keychain,
  account: Account,
  homeOn = () => false,
  openHome: OpenHome = async () => () => null,
  openWindow: () => PlaceInWindow | null = () => ({ place: () => 'account' }),
  watch: Watch = () => {}
): OwnTable {
  let tail = Promise.resolve();
  return {
    names: [
      ...['habits.read', 'habits.change', 'habits.place'],
      ...['home.cards', 'home.log', 'timer.read', 'timer.change'],
    ],
    afterClick: ['habits.change', 'habits.place', 'home.log', 'timer.change'],
    run(name, value, current) {
      const isHome = name.startsWith('home.');
      // Only the alarm asks this. It is no name that a page can call.
      const isOther = name === 'timer.other';
      const allowed = () => !isHome || homeOn();
      if (!allowed()) return failed;
      const signedIn = account.person();
      const placeNow = () => {
        const now = openWindow()?.place?.() ?? null;
        return isOther && now ? (now === 'mac' ? 'account' : 'mac') : now;
      };
      const place = placeNow();
      const actor = account.actor();
      const generation = account.accounts ?? 0;
      if (signedIn === undefined || place === null || !actor) return failed;
      const nothing: OwnAnswer = { ok: true, value: null };
      // Signed out there is only one place.
      if (isOther && signedIn === null) return nothing;
      if (name === 'habits.place') {
        const to = (value as { place?: unknown } | null)?.place;
        const isPlace = to === 'mac' || to === 'account';
        // Signed out there is only this Mac.
        if (signedIn === null || !isPlace || !current()) return failed;
        openWindow()?.choosePlace?.(to);
        return nothing;
      }
      // The habits on this Mac belong to nobody's account, whoever is signed in.
      const local = place === 'mac' || signedIn === null;
      const person = local ? null : signedIn;
      /** Which cards the Home that asks has now. Null once it is closed. */
      let cards: () => Layout | null = () => [];
      const valid = () =>
        allowed() &&
        current() &&
        account.actor() === actor &&
        account.person() === signedIn &&
        placeNow() === place &&
        (account.accounts ?? 0) === generation &&
        cards() !== null;
      const owner = ownerOf(person);
      const path = join(folder, 'habits-' + owner);
      /** The other list of the same person is there. It is never opened here. */
      const hasOther = () =>
        !isHome &&
        signedIn !== null &&
        isThere(join(folder, 'habits-' + ownerOf(local ? signedIn : null)));
      async function run(): Promise<OwnAnswer> {
        if (
          !valid() ||
          !value ||
          typeof value !== 'object' ||
          Array.isArray(value)
        )
          return failed;
        // Without a file of Track nothing can ring, and no key is used.
        if (isOther && !isThere(join(folder, 'pomodoro-' + owner)))
          return nothing;
        // Home says which one it is, and reaches only what its cards show.
        const { session, ...rest } = value as { session?: unknown };
        const asked: object = isHome ? rest : value;
        if (isHome) cards = await openHome(session);
        if (!valid()) return failed;
        /** Throws unless the file is not there or can be read as a whole. */
        const open = async (): Promise<Snapshot> => {
          if (!isThere(path)) return { book: emptyBook(), revision: 'new' };
          const sealed = readWithin(path, sizeLimit);
          if (!sealed) throw new Error('Unreadable habits');
          const { result } = await keychain.decryptStringAsync(sealed);
          if (!valid()) throw new Error('Session changed');
          const stored = JSON.parse(result);
          if (stored.version !== 1 || stored.owner !== owner)
            throw new Error('Unknown habits');
          return { ...stored.state, book: fromFile(stored.state.book) };
        };
        let state = await open();
        let isShown = () => true;
        const save = async (book: Book) => {
          const next = { book, revision: randomUUID() };
          const sealed = await keychain.encryptStringAsync(
            JSON.stringify({
              version: 1,
              owner,
              state: { ...next, book: toFile(book) },
            })
          );
          // The card may have been removed since the call began.
          if (!valid() || !isShown()) throw new Error('Session changed');
          if (sealed.length > sizeLimit) throw new Full();
          writeWhole(path, sealed);
          state = next;
        };
        // Track keeps a file beside this one. Both change in this queue only.
        const files = trackerFile(folder, owner, keychain, valid);
        const host: TrackerHost = {
          signedIn: signedIn !== null,
          local,
          book: state.book,
          loaded: await files.load(),
          valid,
          canLink,
          async reloadBook() {
            state = await open();
            return state.book;
          },
          saveBook: save,
          save: files.save,
        };
        // Even the first edit belongs to the account and the place of the page.
        const prefix = `${actor}/${generation}/${place}/`;
        const now = new Date();
        const reply = (): OwnAnswer => ({
          ok: true,
          value: {
            book: isHome
              ? forHome(state.book, localDay(now), cards() ?? [])
              : state.book,
            revision: prefix + state.revision,
            guest: signedIn === null,
            local,
            other: hasOther(),
          },
        });
        // Home may read another place than the one that is open.
        const isElsewhere = () =>
          signedIn !== null && openWindow()?.place?.() !== place;
        let isSettled = true;
        try {
          const answer = await trackerCommands(
            host,
            { name, value: asked },
            () => prefix + state.revision,
            now,
            (plan, event) => watch(plan, event, isElsewhere())
          );
          if (answer) return answer;
          if (isOther) return nothing;
        } catch (error) {
          // A timer that cannot be saved holds back the time of Focus alone.
          if (name.startsWith('timer.') || !valid()) throw error;
          isSettled = false;
          state = await open();
        }
        if (!valid()) return failed;
        const revision = prefix + state.revision;
        if (
          (name === 'habits.read' || name === 'home.cards') &&
          !Object.keys(asked).length
        )
          return reply();
        if (
          !['habits.change', 'home.log'].includes(name) ||
          !('revision' in asked) ||
          !('action' in asked)
        )
          return failed;
        if (asked.revision !== revision) return { ok: false, why: 'changed' };
        const action = asked.action as Action;
        if (!isSettled && isFocusTime(action)) return failed;
        if (name === 'home.log') {
          if (!FROM_HOME.has(action?.type)) return failed;
          // The timer is always that of Focus, whatever else the action names.
          const isTimer = !['add', 'set', 'undo'].includes(action.type);
          if (isTimer && 'habit' in action) return failed;
          const habit = 'habit' in action ? action.habit : 'focus';
          const { book } = state;
          isShown = () => onHome(book, habit, cards() ?? []);
          if (!isShown()) return failed;
        }
        const id = randomUUID();
        const book = change(state.book, action, now, id);
        // Home changes nothing but today, whatever the action is.
        if (
          name === 'home.log' &&
          !changesOnly(state.book, book, localDay(now))
        )
          return failed;
        // Somebody who never used Track gets no file of it. Its times start then.
        const isTimed = action.type === 'stop' && action.day === undefined;
        if (isTimed && host.loaded.revision !== 'new')
          await stopLinked(host, book, id, now.getTime());
        else await save(book);
        return reply();
      }
      const answer = tail
        .then(run)
        .catch((error): OwnAnswer =>
          error instanceof Full ? { ok: false, why: 'full' } : failed
        );
      tail = answer.then(() => {});
      return answer;
    },
  };
}
