// The made-up entries of a person who has used an older version, how they are
// typed in there, and how another version has to show them. Hosted Macs only.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join, relative } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { createUnopened, remainsUnopened } from './empty-project.mjs';
import { settingsFirst } from './settings.mjs';
import { PRODUCT } from '../desktop-nightly/app-info.mjs';
import { ENGINE } from '../desktop-nightly/contents.mjs';
import { addFile, hasFile } from '../desktop-nightly/lumen-offline.mjs';
import {
  addProject,
  addRecord,
  answersFromIt,
  call,
  hasRecord,
  keyPlace,
  readKey,
  saveKey,
} from '../desktop-nightly/lumen-use.mjs';
import {
  isThere,
  PATHS,
  picture,
  PUBLIC as PLACE,
  run,
  Started,
  until,
} from '../desktop-canary/signed-use/mac.mjs';
import { NOT_TESTED, RED, Stop } from '../desktop-canary/signed-use/words.mjs';
import { engine as pinned } from './engine-pin.mjs';
import {
  engineFault,
  hasEvery,
  isProgram,
  keysIn,
  processesIn,
} from './proof.mjs';

const TASK = 'Buy rice';
const REMINDER = ['File', 'Remind me to export'];
const RETURN = '36';
const MEMORY = 'The shop opens at seven.';
/** What `answersFromIt` asks, and what its made-up model says. */
const QUESTION = 'How much rice is in stock?';
const ANSWER = 'We have 12 kilos of rice.';
/** `mac.mjs` names the app twice. The data of 1.0 is in this folder. */
export const TARGET = {
  ...PLACE,
  data: join(PLACE.data, '..', 'Tuturuuu Desktop'),
};
const LUMEN = join(TARGET.data, 'Lumen/data');
const ENGINE_PROGRAM = join(TARGET.app, ENGINE);
/** Where Lumen's engine saves the keys of a person. */
const SERVICE = 'com.tutur3u.lumen';
/** What only the new version can make, so the planner gets a new format. */
export const FORM = 'Survey one';

/** `RED` is about the app, `NOT_TESTED` about our own reading and pressing. */
export function need(isDone, what, word = RED) {
  if (!isDone) throw new Stop(word, what);
}
const could = (isDone, what) => need(isDone, what, NOT_TESTED);

/** The times are in UTC, as in the note of the engine. */
const processesNow = () =>
  processesIn(
    run(
      ...['env', 'TZ=UTC', 'LC_ALL=C', 'ps', '-axww'],
      ...['-o', 'pid=,ppid=,lstart=,args=']
    )
  );
/** Also the guardian of the engine, which outlives the app for a moment. */
const programsNow = () =>
  processesNow().filter(({ args }) =>
    [TARGET.program, ENGINE_PROGRAM].some((program) => isProgram(args, program))
  );
/** Neither the app nor an engine of it is left from an earlier start. */
export async function assertStopped(what) {
  need(await until(20, () => programsNow().length === 0), what);
}
export const appNow = () =>
  programsNow().find(({ args }) => isProgram(args, TARGET.program))?.pid ??
  null;

/** One start that knows when it began, after everything before has ended. */
export async function openNew() {
  await assertStopped('Something of the app still runs');
  const since = Date.now();
  return Object.assign(await Started.open(TARGET), { since });
}

/**
 * The engine of this very start, once it answers: its process, the app that
 * started it, its folder, its version, and that it asks for its secret.
 */
async function sessionNow(started, engine) {
  let note;
  try {
    note = JSON.parse(readFileSync(join(LUMEN, 'lumen.pid'), 'utf8'));
  } catch {
    return null;
  }
  const fault = engineFault(note, processesNow(), {
    program: ENGINE_PROGRAM,
    app: started.pid,
    since: started.since,
  });
  if (fault) return null;
  try {
    const origin = `http://127.0.0.1:${note.port}`;
    const secret = readFileSync(join(LUMEN, 'session-token'), 'utf8').trim();
    const session = { origin, secret };
    const closed = await fetch(`${origin}/api/meta`, {
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    if (closed.status !== 401) return null;
    const { status, value } = await call(session, 'GET', 'meta');
    if (status !== 200 || value?.version !== engine.version) return null;
    if (engine.format && String(value.format) !== engine.format) return null;
    if (engine.format && realpathSync(value.dataDir) !== realpathSync(LUMEN))
      return null;
    return session;
  } catch {
    return null;
  }
}

/** Version 1.0 has Lumen in its menu. In a newer one Chat starts its engine. */
async function engineOf(started, page, engine) {
  could(started.hands('menu', 'Go', page), `Go > ${page}`);
  const session = await until(120, () => sessionNow(started, engine));
  need(session, 'The engine of this start does not answer');
  // The engine answers first. While its page still comes, a key can get lost.
  if (page === 'Lumen')
    need(started.shows('^Explorer$', 60), 'The page of Lumen did not open');
  return session;
}
/** What the engine of the new version has to say about itself. */
export const NEWER = {
  page: 'Chat',
  engine: { version: pinned.name, format: pinned.lumenFormat },
};

/** The number of the key in use, which is no secret. */
async function slotNow(session) {
  const { value } = await call(session, 'GET', 'keys');
  return value?.providers?.find(({ name }) => name === 'openai')?.active;
}
/** Names and times only: without `-d`, no secret is read and macOS asks nobody. */
const savedKeys = () =>
  keysIn(run('security', 'dump-keychain', PATHS.keychain), SERVICE);

const escaped = (text) => text.replace(/[\\^$.*+?()[\]{}|]/gu, '\\$&');

/** The chat is in the list on the page. Returns how to find it there. */
function chatShown(started, { chat }) {
  const title = `^${escaped(chat.title || QUESTION)}`;
  need(started.shows(title, 30), 'The chat is not in the list on the page');
  return title;
}

/** The chat and the project as the person sees them, with a picture of each. */
export async function assertShown(started, entries) {
  closeOffer(started);
  could(started.hands('menu', 'Go', 'Chat'), 'Go > Chat');
  const title = chatShown(started, entries);
  could(started.hands('press', title), 'press the chat');
  need(started.shows(`^${escaped(ANSWER)}`, 30), 'The answer is not shown');
  picture('chat-on-the-page');
  could(started.hands('menu', PRODUCT, 'Settings…'), 'Settings');
  could(started.shows('^Projects$', 30), 'Settings did not open');
  could(started.hands('press', '^Projects$'), 'press Projects');
  need(started.shows('^Shop$', 30), 'The workspace is not shown');
  need(started.shows('^Storeroom$', 15), 'The project is not shown');
  picture('project-on-the-page');
  could(started.hands('press', '^Close$'), 'press Close');
}

/** The app offers its lock once, after a minute. Its buttons are its own. */
function closeOffer(started) {
  if (started.shows('^Not Now$', 0)) started.hands('press', '^Not Now$');
}

/** Makes a form. The app has to copy the planner before that. */
export async function addForm(started) {
  need(copiesBefore() === 0, 'There is such a copy already', NOT_TESTED);
  await forms(started);
  for (const [verb, words] of [
    ['press', '^New form$'],
    ['click', '^Form title$'],
  ])
    could(started.hands(verb, words), `${verb} ${words}`);
  could(started.hands('front'), 'The app is not in front');
  run(PATHS.hands, 'type', FORM);
  could(started.shows(`^${FORM}$`), 'The form could not be named');
  // The words may be there from before, so the app gets time first.
  await sleep(3000);
  could(started.shows('^Saved on this Mac$'), 'The form was not saved');
  need(copiesBefore() === 1, 'There is no copy for version 1.0');
}
export async function forms(started) {
  closeOffer(started);
  could(started.hands('menu', 'Go', 'Apps'), 'Go > Apps');
  await sleep(1000);
  could(started.hands('press', '^Forms$'), 'press Forms');
  need(started.shows('^New form$', 30), 'Forms did not open');
}
/** The copies that the app makes before a new format. */
const copiesBefore = () =>
  readdirSync(join(TARGET.data, 'This Mac'), { recursive: true }).filter(
    (path) => /(?:^|\/)copies\/\d{8}-format\.db$/u.test(path)
  ).length;

/** Home has a field with the same name, so Tasks has to be there first. */
async function tasks(started) {
  closeOffer(started);
  could(started.hands('menu', 'Go', 'Tasks'), 'Go > Tasks');
  need(started.shows('^New list$', 30), 'Tasks did not open');
  const isAway = () => !started.shows('^Nothing planned today', 0);
  need(await until(10, isAway), 'Home did not go away');
}

/** `page` is where this version starts the engine. */
export async function fill(started, secret, { page, engine, version }) {
  await tasks(started);
  could(started.hands('click', '^Add a task$'), 'click Add a task');
  run(PATHS.hands, 'type', TASK);
  could(started.shows(`^${TASK}$`, 5), 'The task could not be typed');
  run(PATHS.hands, 'key', RETURN);
  need(started.shows(`^${TASK}$`), 'The task was not added');
  need(started.asked('item', ...REMINDER) === 'marked', 'The first setting');
  could(started.hands('menu', ...REMINDER), 'The setting');
  need(started.asked('item', ...REMINDER) === 'plain', 'The changed setting');

  const session = await engineOf(started, page, engine);
  const { list } = await addRecord(session);
  need(list, 'The first record');
  const { project } = await addProject(session);
  need(project, 'The second project');
  const { list: second } = await addRecord(session, project);
  need(second, 'The record of the second project');
  need((await saveKey(session, secret)) === '200', 'The key was not saved');
  need((await answersFromIt(session)).passed, 'The chat got no answer');
  const { value: chats } = await call(session, 'GET', 'chat');
  const chat = Array.isArray(chats) && chats.length === 1 ? chats[0].id : null;
  need(chat, 'The chat is not in the list');
  const { file } = await addFile(session);
  need(file, 'The file was not added');
  const { value: made } = await call(session, 'POST', 'mind/capture', {
    text: MEMORY,
    as: 'memory',
  });
  need(made?.memoryId, 'The memory was not saved');
  const key = { active: await slotNow(session), saved: savedKeys() };
  need(key.active && key.saved.length, 'The place of the key', NOT_TESTED);
  const entries = {
    ...{ list, project, second, file, key },
    chat: { id: chat, title: chats[0].title },
    memory: made.memoryId,
  };
  await assertRecords(session, entries);
  if (version === '1.0.3') {
    entries.empty = await createUnopened(LUMEN, call.bind(null, session));
    need(entries.empty, 'The unopened project was not created');
  }
  return entries;
}

async function assertRecords(session, entries) {
  const { list, project, second, chat, file, memory, key } = entries;
  need(await hasRecord(session, list), 'The record is lost');
  need(
    await hasRecord(session, second, project),
    'The record of the second project is lost'
  );
  // The first project doesn't have it, so it really is in the second one.
  need(!(await hasRecord(session, second)), 'The projects are mixed up');
  const { value: chats } = await call(session, 'GET', 'chat');
  need(chats?.length === 1 && chats[0].id === chat.id, 'The chat is lost');
  const { value: said } = await call(session, 'GET', `chat/${chat.id}`);
  need(said?.turns?.length === 1, 'The chat has other questions');
  const turn = JSON.stringify(said.turns[0]);
  for (const words of [QUESTION, ANSWER])
    need(turn.includes(words), 'The words of the chat are lost');
  need(await hasFile(session, file), 'The file is lost');
  const { value: studio } = await call(session, 'GET', 'studio');
  const kept = studio?.entries?.find(({ id }) => id === memory);
  need(kept?.kind === 'memory' && kept.body === MEMORY, 'The memory is lost');
  need((await keyPlace(session)) === 'keychain', 'The key has another place');
  const read = await readKey(session);
  need(read === '200', 'The saved key cannot be read');
  // The same key as before, not another one that happens to work.
  need((await slotNow(session)) === key.active, 'Another key is in use');
  need(hasEvery(key.saved, savedKeys()), 'The first saved key is gone');
}

/** Everything of `fill` is there, in the app that is running now. */
export async function assertKept(started, entries, { page, engine }) {
  await tasks(started);
  need(started.shows(`^${TASK}$`), 'The task is lost');
  need(started.asked('item', ...REMINDER) === 'plain', 'The setting is lost');
  const session = await engineOf(started, page, engine);
  if (entries.empty && engine.format)
    need(
      await remainsUnopened(LUMEN, call.bind(null, session), entries.empty),
      'The unopened project changed or did not report its missing database'
    );
  await assertRecords(session, entries);
  // Then its page is there too, and whoever quits next is heard.
  if (page === NEWER.page) chatShown(started, entries);
}

/**
 * The files of the planner and of Lumen with their sums. Nothing of them may
 * change before the person has answered the question of the new version.
 */
export function libraryNow(data = TARGET.data) {
  const files = [];
  for (const part of ['This Mac', 'Lumen']) {
    const root = join(data, part);
    if (!isThere(root)) continue;
    for (const entry of readdirSync(root, {
      recursive: true,
      withFileTypes: true,
    })) {
      if (!entry.isFile()) continue;
      const path = join(entry.parentPath, entry.name);
      const sum = createHash('sha256').update(readFileSync(path)).digest('hex');
      files.push(`${relative(data, path)} ${sum}`);
    }
  }
  need(files.length > 1, 'There is no library', NOT_TESTED);
  return files.sort().join('\n');
}

export async function assertSettingsFirst(started) {
  closeOffer(started);
  await settingsFirst(
    started,
    PRODUCT,
    could,
    need,
    (seconds) => until(seconds, () => sessionNow(started, NEWER.engine)),
    () => !programsNow().some(({ args }) => isProgram(args, ENGINE_PROGRAM))
  );
  await started.home();
}
