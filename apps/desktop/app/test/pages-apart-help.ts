import { registerHooks } from 'node:module';
import type { Kind } from '../src/main/pages/view.ts';
import { type FakeContents, own, seen, session } from './fake-electron.ts';
import { MAY } from './page-permissions.ts';

const fake = new URL('./fake-electron.ts', import.meta.url).href;
registerHooks({
  resolve: (specifier, context, next) =>
    specifier === 'electron'
      ? { url: fake, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context),
});
session.fromPartition = () => own;
const { createPagesView } = await import('../src/main/pages/view.ts');
const { PAGES_ORIGIN } = await import('../src/main/pages/files.ts');
const { HOME, NOTIFICATIONS, SEARCH, SETTINGS } =
  await import('../src/main/pages/apart.ts');
const { createOwnCalls, storeTable } =
  await import('../src/main/pages/own-calls.ts');
const { TABLE } = await import('../src/main/this-mac/store.ts');
const { APPS } = await import('../src/main/this-mac/apps/list.ts');

const NO_MAC = {} as Parameters<typeof storeTable>[0];
export const STORE = [...storeTable(NO_MAC).names];
export const OTHERS = [
  'calendar.display',
  ...new Set([...SETTINGS, ...SEARCH, ...NOTIFICATIONS, ...HOME]),
  ...['apps.open', 'chat.chats', 'saveFile', 'signIn', 'worlds.booths'],
  ...['apps.openShop', 'taskTrash', 'taskChoices', 'apps.onlineTasks'],
  ...['habits.read', 'habits.change', 'habits.place'],
  ...['timer.read', 'timer.change', 'apps.onlineTrack'],
  ...['team.menu', 'team.deployments', 'team', 'team.later', 'Team.menu'],
  ...['apps.team', 'apps.openTeam', ...MAY.vision.alone],
];
export const KINDS = [
  ...Object.keys(TABLE),
  ...APPS.flatMap(({ kinds }) => kinds.map(({ kind }) => kind)),
];
export const refused = { ok: false, why: 'failed' };
export const cancelled = { ok: false, status: 0, code: 'cancelled' };
export const soon = () => new Promise((resolve) => setImmediate(resolve));

/** The view at this place, and a page in it that can save or not. */
export async function at(
  place: string,
  kind: Kind = 'apps',
  afterClick: string[] = []
) {
  const reached: string[] = [];
  const page = { saves: true, asked: 0 };
  const person = { leaves: true, lost: 0 };
  const view = createPagesView({
    kind,
    colour: '#ffffff',
    passing: false,
    bridge: {
      version: '0.6.5',
      engine: () => null,
      isOpen: () => true,
      maySend: () => true,
      mayLetOut: async () => false,
    },
    own: createOwnCalls(
      [
        {
          names: [...STORE, ...OTHERS],
          afterClick,
          run(name) {
            reached.push(name);
            return { ok: true, value: name };
          },
        },
      ],
      () => true,
      // The limit for a script gone wild is tested elsewhere.
      (
        (now) => () =>
          (now += 1_000)
      )(0)
    ),
    leaves: () => person.leaves,
    openLink() {},
    toOld() {},
    moved() {},
    lost() {
      person.lost += 1;
    },
  });
  const contents = seen.contents.at(-1) as FakeContents;
  const send = contents.send.bind(contents);
  contents.send = (channel, ...values) => {
    send(channel, ...values);
    if (channel !== 'pages:save') return;
    page.asked += 1;
    const from = { senderFrame: contents.mainFrame };
    setImmediate(() =>
      contents.ipc.emit('pages:saved', from, values[0], page.saves)
    );
  };
  let loads = 0;
  contents.reload = () => {
    loads += 1;
    contents.emit('did-start-navigation', { isMainFrame: true });
    contents.emit('did-navigate', {}, contents.url);
  };
  await view.show(place);
  return {
    contents,
    page,
    reached,
    view,
    loads: () => loads,
    lost: () => person.lost,
    stay() {
      person.leaves = false;
    },
    ask: (
      name: string,
      value: unknown = {},
      frame: object = contents.mainFrame
    ) =>
      contents.ipc.handlers.get('pages:own')?.(
        { senderFrame: frame },
        name,
        value
      ),
    lumen: () =>
      contents.ipc.handlers.get('pages:call')?.(
        { senderFrame: contents.mainFrame },
        1,
        'meta',
        {}
      ),
    /** The page changes its own address, as a link or a script does. */
    goes(to: string) {
      contents.url = `${PAGES_ORIGIN}/#${to}`;
      contents.mainFrame.url = contents.url;
      contents.emit('did-navigate-in-page', {}, contents.url, true);
    },
  };
}
export const allowed = (name: string) => ({ ok: true, value: name });
