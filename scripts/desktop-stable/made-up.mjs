// The made-up entries of a person who has used an older version, how they are
// typed in there, and how another version has to show them. Hosted Macs only.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join, relative } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { createUnopened, remainsUnopened } from './empty-project.mjs';
import { ANSWER, askWithModel, askWithoutModel, QUESTION } from './ask.mjs';
import { addMemory, MEMORY } from './memory.mjs';
import { leaveSettings, settingsFirst } from './settings.mjs';
import { PRODUCT } from '../desktop-nightly/app-info.mjs';
import { ENGINE } from '../desktop-nightly/contents.mjs';
import { addFile, hasFile } from '../desktop-nightly/lumen-offline.mjs';
import {
  addProject,
  addRecord,
  answersFromIt,
  answersOnPage,
  call,
  hasRecord,
  keyPlace,
  readKey,
  saveKey,
} from '../desktop-nightly/lumen-use.mjs';
import {
  assertNoPrompt,
  isThere,
  note as recordFinding,
  PATHS,
  picture,
  PUBLIC as PLACE,
  run,
  Started,
  until,
} from '../desktop-canary/signed-use/mac.mjs';
import { rowWords } from '../desktop-canary/signed-use/steps.mjs';
import { NOT_TESTED, RED, Stop } from '../desktop-canary/signed-use/words.mjs';
import {
  engineFault,
  hasEvery,
  isProgram,
  isOneLess,
  isOnly,
  keysIn,
  processesIn,
} from './proof.mjs';
import { EARLIER, NEWER } from './shown.mjs';

export { EARLIER, NEWER, shownBy } from './shown.mjs';

const TASK = 'Buy rice';
const REMINDER = ['File', 'Remind me to export'];
const RETURN = '36';
const ESCAPE = '53';
const TAB = '48';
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
const FORM = 'Survey one';
/** What no version before 1.1.2 can read. */
const SUBTASK = 'Look at the price';
const SUBTASK_ROW = rowWords(SUBTASK);
const SLIDE = 'Rice and tea';
const SLIDE_TEXT = '^Write your slides in Markdown';
/** Here the preview and the text of slides lie one below the other. */
const NARROW = '1024';
/** In the sidebar, macOS reads when it was changed behind its name. */
export const FORM_ROW = rowWords(FORM);
export const NO_FORMS = '^No forms yet$';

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
export async function sessionNow(started, { engine, runs }) {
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
    runs,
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
    if (value.desktopService !== engine.service) return null;
    if (engine.format && String(value.format) !== engine.format) return null;
    if (engine.format && realpathSync(value.dataDir) !== realpathSync(LUMEN))
      return null;
    return session;
  } catch {
    return null;
  }
}

/** Starts the engine of this version from the menu, and opens its chat. */
export const LUMEN_ITEM = EARLIER.menu;
export async function engineOf(started, version) {
  const { field, menu } = version;
  could(started.hands('menu', ...menu), menu.join(' > '));
  const session = await until(120, () => sessionNow(started, version));
  need(session, 'The engine of this start does not answer');
  // The engine answers first. While its page still comes, a key can get lost.
  need(started.shows(field, 60), 'The page of Lumen did not open');
  return session;
}

/** `project` is for a person whose first project is deleted: it answers nothing. */
async function openAI(session, project) {
  const { value } = await call(
    ...[session, 'GET', 'keys', undefined, undefined, project]
  );
  return value?.providers?.find(({ name }) => name === 'openai');
}
/** The number of the key in use, which is no secret. */
export const slotNow = async (session, project) =>
  (await openAI(session, project))?.active;
/** Names and times only: without `-d`, no secret is read and macOS asks nobody. */
export const savedKeys = () =>
  keysIn(run('security', 'dump-keychain', PATHS.keychain), SERVICE);

const setKey = (session, slot) =>
  call(session, 'PUT', 'keys/openai/active', { slot });
/** The engine finds exactly this key again, and macOS has nothing to ask. */
async function assertKey(session, slot) {
  need((await keyPlace(session)) === 'keychain', 'The new key has no place');
  need((await readKey(session)) === '200', 'The new key cannot be read');
  need((await slotNow(session)) === slot, 'Another key is in use');
  assertNoPrompt();
}
/** A second key, saved by the version that runs now. Returns its number. */
export async function addKey(started, secret, version) {
  const session = await engineOf(started, version);
  const label = 'Made up later';
  const body = { label, value: secret };
  const { status } = await call(session, 'POST', 'keys/openai/slots', body);
  need(status === 200, 'The new key was not saved');
  const slot = (await openAI(session))?.slots?.find(
    (one) => one.label === label
  )?.id;
  need(slot, 'The new key is not in the list');
  need((await setKey(session, slot)).status === 200, 'The new key has no use');
  await assertKey(session, slot);
  return slot;
}
/** After a restart, which changes nothing about the key in use. */
export const assertSavedKey = async (started, slot, version) =>
  assertKey(await engineOf(started, version), slot);

/** No list names the key, macOS does not keep it, and the engine has none to use. */
async function assertNoKey(session, slot, others) {
  const slots = (await openAI(session))?.slots;
  need(Array.isArray(slots), 'The list of keys cannot be read');
  need(!slots.some(({ id }) => id === slot), 'The removed key is in the list');
  need(isOnly(others, savedKeys()), 'The keychain holds other keys');
  const read = await readKey(session);
  need(read === '400 key_missing', 'The removed key still answers');
  assertNoPrompt();
}
/**
 * Removes the key in use, by the same call as the app where it lets people do
 * it. Returns what the keychain still holds, for the look after a restart.
 */
export async function removeKey(started, slot, version) {
  const session = await engineOf(started, version);
  await assertKey(session, slot);
  const before = savedKeys();
  const path = `keys/openai/slots/${slot}`;
  const { status, value } = await call(session, 'DELETE', path);
  need(status === 200 && value?.removed !== false, 'The key was not removed');
  const others = savedKeys();
  need(isOneLess(before, others), 'Not exactly one key left the keychain');
  await assertNoKey(session, slot, others);
  return others;
}
/** After a restart. The key `next` is in use when this ends, if there is one. */
export async function assertRemovedKey(started, slot, others, version, next) {
  const session = await engineOf(started, version);
  await assertNoKey(session, slot, others);
  if (!next) return need(others.length === 0, 'Another key is left');
  need((await setKey(session, next)).status === 200, 'The first key');
  await assertKey(session, next);
}

const escaped = (text) => text.replace(/[\\^$.*+?()[\]{}|]/gu, '\\$&');

/** The chat is in the list on the page. Returns how to find it there. */
function chatShown(started, { chat }) {
  const title = `^${escaped(chat.title || QUESTION)}`;
  need(started.shows(title, 30), 'The chat is not in the list on the page');
  return title;
}

/** The chat, the memory and the project as the person sees them, with pictures. */
export async function assertShown(started, entries) {
  closeOffer(started);
  could(started.hands('menu', ...NEWER.menu), NEWER.menu.join(' > '));
  const title = chatShown(started, entries);
  could(started.hands('press', title), 'press the chat');
  need(started.shows(`^${escaped(ANSWER)}`, 30), 'The answer is not shown');
  picture('chat-on-the-page');
  could(started.hands('press', '^Memory$'), 'press Memory');
  need(
    started.shows(`(?:^| )${escaped(MEMORY)}$`, 30),
    'The memory is not shown on its page'
  );
  picture('memory-on-the-page');
  could(started.hands('menu', PRODUCT, 'Settings…'), 'Settings');
  could(started.shows('^Library$', 30), 'Settings did not open');
  could(started.hands('press', '^Library$'), 'press Library');
  could(started.hands('press', '^Projects$'), 'press Projects');
  need(started.shows('^Shop$', 30), 'The workspace is not shown');
  need(started.shows('^Storeroom$', 15), 'The project is not shown');
  picture('project-on-the-page');
  could(started.hands('press', '^API Keys$'), 'press API Keys');
  need(
    started.shows('^(?:Key saved|Connected)$', 30),
    'The saved key is not shown'
  );
  need(
    started.hasOnly(
      '^Saving, changing and removing keys isn’t available in this version\\.',
      '^Add a key for'
    ),
    'It offers to save a key, or does not say that it cannot'
  );
  picture('key-on-the-page');
  could(await leaveSettings(started, NEWER.settings[0][0]), 'Leave Settings');
}

/** The app offers its lock once, after a minute. Its buttons are its own. */
function closeOffer(started) {
  if (started.shows('^Not Now$', 0)) started.hands('press', '^Not Now$');
}

const isOffered = () => {
  try {
    const file = join(TARGET.data, 'app-lock.json');
    return JSON.parse(readFileSync(file, 'utf8')).offered === true;
  } catch {
    return false;
  }
};
/**
 * Waits for that offer and says no, so that it takes no key of a later step.
 * It comes after a minute in front and at least five seconds without a key, but
 * not when nobody has pressed anything for longer than half a minute. The app
 * keeps in its file that it has asked. The very first start never asks.
 */
export async function declineOffer(started) {
  // After "Install now" the installer has started it, maybe behind other apps.
  run('open', '-a', TARGET.app);
  const isInFront = () => started.hands('front');
  could(await until(10, isInFront), 'The app does not come to the front');
  const end = Date.now() + 120_000;
  while (!isOffered() && Date.now() < end) {
    could(isInFront(), 'The app is not in front');
    run(PATHS.hands, 'key', ESCAPE);
    await until(20, isOffered);
  }
  could(isOffered(), 'The app did not offer its lock');
  if (started.shows('^Not Now$', 5))
    could(started.hands('press', '^Not Now$'), 'press Not Now');
  need(await until(10, () => !started.shows('^Not Now$', 0)), 'It asks on');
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
/**
 * Makes a subtask, which only this version can read. The app has to copy the
 * planner before that, so that there is a way back to 1.1.1.
 */
export async function addSubtask(started) {
  const before = copiesBefore();
  await tasks(started, NEWER);
  openTask(started);
  need(started.shows('^Add a subtask$', 15), 'The task takes no subtask');
  could(started.hands('click', '^Add a subtask$'), 'click Add a subtask');
  could(started.hands('front'), 'The app is not in front');
  run(PATHS.hands, 'type', SUBTASK);
  run(PATHS.hands, 'key', RETURN);
  need(started.shows(SUBTASK_ROW, 15), 'The subtask was not added');
  need(
    await until(10, () => copiesBefore() === before + 1),
    'There is no copy from before the subtask'
  );
}
const updateChoice = () => {
  try {
    return JSON.parse(readFileSync(join(TARGET.data, 'updates.json'), 'utf8'));
  } catch {
    return null;
  }
};
/** Without this choice, the older version would bring the new one back. */
export function assertAsksFirst(what) {
  const choice = updateChoice();
  need(choice?.auto === true && choice.when === 'ask', what);
}
/** The first step back on the download page: updates only after a question. */
export async function askFirst(started) {
  closeOffer(started);
  could(started.hands('menu', PRODUCT, 'Settings…'), 'Settings');
  could(started.hands('press', '^Updates$'), 'press Updates');
  need(started.shows('^Install updates$', 30), 'The choice is not there');
  // The app keeps this choice only after a click of the mouse or a key.
  // A click while the page or the list still opens would miss.
  const inFront = (words) => started.told('top', '30', words).status === 0;
  could(inFront('^On next quit$'), 'Install updates is not in front');
  could(started.hands('click', '^On next quit$'), 'open Install updates');
  could(inFront('^Ask first$'), 'Ask first is not in front');
  could(started.hands('click', '^Ask first$'), 'click Ask first');
  need(
    await until(10, () => updateChoice()?.when === 'ask'),
    'The choice was not kept'
  );
  need(started.hasOnly('^Ask first$', '^On next quit$'), 'It shows another');
  assertAsksFirst('The choice was not kept');
  picture('ask-first');
  could(await leaveSettings(started, NEWER.settings[0][0]), 'Leave Settings');
}
/** After the way back the task is there, as it was before its subtask. */
export async function assertNoSubtask(started) {
  await tasks(started, NEWER);
  need(started.shows(`^${TASK}$`, 15), 'The task is lost');
  need(started.hasOnly(`^${TASK}$`, SUBTASK_ROW), 'The subtask is still there');
}
/** Types into the text of new slides after a real click, in a narrow window. */
export async function addSlides(started) {
  closeOffer(started);
  await started.openApp('Slides');
  need(started.shows('^New slides$', 30), 'Slides did not open');
  could(started.hands('wide', NARROW), 'The width of the window');
  could(started.hands('press', '^New slides$'), 'press New slides');
  need(started.shows(SLIDE_TEXT, 30), 'The slides did not open');
  could(started.hands('scroll', SLIDE_TEXT), 'The text is not in the window');
  could(started.hands('click', SLIDE_TEXT), 'click the text of the slides');
  could(started.hands('front'), 'The app is not in front');
  run(PATHS.hands, 'type', SLIDE);
  need(
    started.hands('focus', '10', `^${SLIDE}$`),
    'The click did not reach the text of the slides'
  );
  // The words may be there from before, so the app gets time first.
  await sleep(3000);
  could(started.shows('^Saved on this Mac$'), 'The slides were not saved');
}
export async function forms(started) {
  closeOffer(started);
  await started.openApp('Forms');
  need(started.shows('^New form$', 30), 'Forms did not open');
}
/** The copies that the app makes before a new format. */
const copiesBefore = () =>
  readdirSync(join(TARGET.data, 'This Mac'), { recursive: true }).filter(
    (path) => /(?:^|\/)copies\/\d{8}-format\.db$/u.test(path)
  ).length;

/** Home has a field with the same name, so Tasks has to be there first. */
async function tasks(started, version) {
  closeOffer(started);
  could(started.hands('menu', 'Go', 'Tasks'), 'Go > Tasks');
  need(started.shows('^New list$', 30), 'Tasks did not open');
  if (version.keepsHome) {
    const { status } = started.told('top', '30', '^New list$');
    return could(status === 0, 'Tasks is not in front');
  }
  const isAway = () => !started.shows('^Nothing planned today', 0);
  need(await until(10, isAway), 'Home did not go away');
}

/** Of two fields with this name, that of Tasks is the larger one. */
const addField = ({ keepsHome }) =>
  keepsHome ? ['at', '^Add a task$', '100', '20'] : ['click', '^Add a task$'];

export async function addTask(started, name, version) {
  await tasks(started, version);
  could(started.hands(...addField(version)), 'click Add a task');
  run(PATHS.hands, 'type', name);
  could(started.shows(`^${name}$`, 5), 'The task could not be typed');
  run(PATHS.hands, 'key', RETURN);
  need(started.shows(`^${name}$`), 'The task was not added');
}

/** Home lists the task too, so the keys go to it from the field of Tasks. */
function openTask(started) {
  could(started.hands(...addField(NEWER)), 'click Add a task');
  const isThere = () => {
    run(PATHS.hands, 'key', TAB);
    return started.hands('on', '1', `^${TASK}$`);
  };
  could(Array.from({ length: 8 }).some(isThere), 'The keys miss the task');
  run(PATHS.hands, 'key', RETURN);
}

/** `older` is the version that the person has before the update. */
export async function fill(started, secret, older) {
  await addTask(started, TASK, older);
  need(started.asked('item', ...REMINDER) === 'marked', 'The first setting');
  could(started.hands('menu', ...REMINDER), 'The setting');
  need(started.asked('item', ...REMINDER) === 'plain', 'The changed setting');

  const session = await engineOf(started, older);
  const { list } = await addRecord(session);
  need(list, 'The first record');
  const { project } = await addProject(session);
  need(project, 'The second project');
  const { list: second } = await addRecord(session, project);
  need(second, 'The record of the second project');
  const saveIt = async () =>
    need((await saveKey(session, secret)) === '200', 'The key was not saved');
  if (older.isNewer) {
    askWithoutModel(started, older);
    const send = () => askWithModel(started, older);
    need(await answersOnPage(session, send), 'The chat got no answer');
    await saveIt();
  } else {
    await saveIt();
    need((await answersFromIt(session)).passed, 'The chat got no answer');
  }
  const { value: chats } = await call(session, 'GET', 'chat');
  const chat = Array.isArray(chats) && chats.length === 1 ? chats[0].id : null;
  need(chat, 'The chat is not in the list');
  const { file } = await addFile(session);
  need(file, 'The file was not added');
  const memory = await addMemory(call.bind(null, session), older);
  const key = { active: await slotNow(session), saved: savedKeys() };
  need(key.active && key.saved.length, 'The place of the key', NOT_TESTED);
  const entries = {
    ...{ list, project, second, file, key },
    chat: { id: chat, title: chats[0].title },
    memory,
  };
  await assertRecords(session, entries);
  if (older.version === '1.0.3') {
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
export async function assertKept(started, entries, version) {
  await tasks(started, version);
  need(started.shows(`^${TASK}$`), 'The task is lost');
  need(started.asked('item', ...REMINDER) === 'plain', 'The setting is lost');
  const session = await engineOf(started, version);
  if (entries.empty && version.engine.format)
    need(
      await remainsUnopened(LUMEN, call.bind(null, session), entries.empty),
      'The unopened project changed or did not report its missing database'
    );
  await assertRecords(session, entries);
  // Then its page is there too, and whoever quits next is heard.
  if (version.isNewer) chatShown(started, entries);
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

export async function assertSettingsFirst(started, version) {
  closeOffer(started);
  await settingsFirst(
    started,
    PRODUCT,
    could,
    need,
    (seconds) => until(seconds, () => sessionNow(started, version)),
    () =>
      version.startsEngine ||
      !programsNow().some(({ args }) => isProgram(args, ENGINE_PROGRAM)),
    version.settings
  );
  await started.home();
}
