// Usage: steps.mjs unsent|library|control, on a hosted Mac only.
// The steps of Gap owner A for the signed Canary 56. Every change is made with
// a real click or key, because the app takes no other. All data is made up.
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  assertFresh,
  assertNoPrompt,
  CANARY,
  newKeychain,
  PATHS,
  picture,
  run,
  Started,
  step,
} from './mac.mjs';
import {
  GREEN,
  LOSS_SEEN,
  NOT_TESTED,
  RED,
  Stop,
} from '../desktop-canary/signed-use/words.mjs';
import { isGone } from '../desktop-canary-update/look.mjs';
import { exact, MADE_UP, only, row, SCREEN, within } from './screen.mjs';

const KEY = { a: '0', q: '12', enter: '36' };
const MINUTES = 13;

// The test could not do something of its own.
const could = (isDone, what) => {
  if (!isDone) throw new Stop(NOT_TESTED, what);
};
// The app did not do what it has to.
const must = (isDone, what) => {
  if (!isDone) throw new Stop(RED, what);
};

let app;

/** The expected text has to come. */
const see = (pattern, what, seconds = 20) =>
  must(app.shows(pattern, seconds), `“${what}” did not come`);
const word = (key, seconds) => see(only(key), SCREEN[key].text, seconds);
/** A list is read as a whole before anything counts as gone. */
const gone = (marker, pattern, what) =>
  must(isGone(app, only(marker), pattern, 3), `“${what}” is still there`);

/** A real click of the mouse. */
async function click(pattern, what) {
  could(app.hands('click', pattern), `click “${what}”`);
  await sleep(1200);
}
const tap = (key) => click(only(key), SCREEN[key].text);
function key(name, command = false) {
  could(app.hands('front'), 'the app is not in front');
  run(PATHS.hands, 'key', KEY[name], ...(command ? ['cmd'] : []));
}
async function type(text) {
  could(app.hands('front'), 'the app is not in front');
  run(PATHS.hands, 'type', text);
  await sleep(800);
}
async function fill(field, text, { isReplaced = false } = {}) {
  await tap(field);
  if (isReplaced) key('a', true);
  await type(text);
}

async function lumen() {
  could(
    app.hands('menu', SCREEN.go.text, SCREEN.lumen.text),
    `menu “${SCREEN.go.text}” > “${SCREEN.lumen.text}”`
  );
  await sleep(2000);
}
async function part(name) {
  await tap(name);
  await sleep(1500);
}
async function settings(place) {
  const item = `${SCREEN.settings.text}…`;
  could(app.hands('menu', CANARY.name, item), `menu “${item}”`);
  await sleep(1500);
  await tap(place);
}
async function closeSettings() {
  await tap('close');
}

async function open() {
  app = await Started.open(CANARY);
}
async function reopen() {
  await open();
  await sleep(5000);
  assertNoPrompt();
}

async function install() {
  await step('install and first start', async () => {
    assertFresh(CANARY);
    newKeychain();
    run('ditto', join(PATHS.opened, `${CANARY.name}.app`), CANARY.app);
    await open();
    await app.firstPage();
  });
}

/** Steps 1 to 3. */
async function unsent() {
  await step('1 open Lumen', async () => {
    await lumen();
    word('start', 60);
    word('ask');
    word('noModel');
  });
  await step('2 unsent text: go back', async () => {
    await fill('ask', MADE_UP.question);
    await sleep(3000);
    key('q', true);
    word('unsentTitle');
    word('unsentBody');
    word('quitAnyway');
    word('goBack');
    key('enter');
    await sleep(3000);
    must(app.isRunning(), 'Return ended the app');
    see(exact(MADE_UP.question), MADE_UP.question);
    picture('step-2');
  });
  await step('3 unsent text: quit anyway', async () => {
    key('q', true);
    word('unsentTitle');
    await tap('quitAnyway');
    await app.assertGone();
    await reopen();
    await lumen();
    word('ask', 60);
    must(
      isGone(app, only('ask'), exact(MADE_UP.question), 3),
      `“${MADE_UP.question}” is still in the field`
    );
    picture('step-3');
    await app.quit();
  });
  return GREEN;
}

async function addRecord(title) {
  await tap('addRecord');
  word('newRecord');
  await fill('memoryTitle', title);
}
async function question(titleKey, values, bodyKey) {
  see(
    only(titleKey, values),
    SCREEN[titleKey].text.replace('${name}', values.name)
  );
  see(within(bodyKey), SCREEN[bodyKey].text);
}
async function memoryIsThere() {
  see(row(MADE_UP.memory), MADE_UP.memory);
}

/** Steps 4 to 8, 10 and then 9. Deleting and restoring come before export. */
async function library() {
  await step('open Lumen', async () => {
    await lumen();
    word('start', 60);
  });
  await step('4 new project', async () => {
    await settings('placeProjects');
    await tap('newProject');
    await fill('projectName', MADE_UP.project);
    await tap('create');
    word('projectCreated');
    see(exact(MADE_UP.project), MADE_UP.project);
    await tap('open');
    word('projectOpened');
    picture('step-4');
  });
  const actions = (name) =>
    click(only('actionsFor', { name }), `Actions for ${name}`);
  await step('5 rename it', async () => {
    await actions(MADE_UP.project);
    await tap('rename');
    await fill('projectName', MADE_UP.renamed, { isReplaced: true });
    await tap('saveName');
    word('projectRenamed');
    see(exact(MADE_UP.renamed), MADE_UP.renamed);
    gone('newProject', exact(MADE_UP.project), MADE_UP.project);
    picture('step-5');
    await closeSettings();
  });
  await step('6 add a record, with unsaved changes', async () => {
    await lumen();
    await part('partRecords');
    word('noRecords', 30);
    await addRecord(MADE_UP.record);
    await tap('cancel');
    word('unsaved');
    word('keepEditing');
    await tap('keepEditing');
    see(exact(MADE_UP.record), MADE_UP.record);
    await tap('save');
    word('recordAdded');
    see(row(MADE_UP.record), MADE_UP.record);
    picture('step-6');
  });
  await step('7 edit, delete and bring back', async () => {
    await click(row(MADE_UP.record), MADE_UP.record);
    await tap('edit');
    word('editRecord');
    await fill('memoryTitle', MADE_UP.changed, { isReplaced: true });
    await tap('save');
    word('changesSaved');
    see(row(MADE_UP.changed), MADE_UP.changed);
    await click(row(MADE_UP.changed), MADE_UP.changed);
    await tap('remove');
    await question(
      'deleteRecordTitle',
      { name: MADE_UP.changed },
      'deleteRecordBody'
    );
    await tap('yesDelete');
    word('recordDeleted');
    word('undo');
    gone('addRecord', row(MADE_UP.changed), MADE_UP.changed);
    await tap('undo');
    word('recordBack');
    see(row(MADE_UP.changed), MADE_UP.changed);
    picture('step-7');
  });
  await step('8 add a memory, delete and bring back', async () => {
    await part('partMemory');
    word('noMemories', 30);
    await tap('addMemory');
    await fill('memoryTitle', MADE_UP.memory);
    await fill('memoryNote', MADE_UP.memoryText);
    await tap('save');
    word('memoryAdded');
    await memoryIsThere();
    await click(row(MADE_UP.memory), MADE_UP.memory);
    await tap('remove');
    await question(
      'deleteRecordTitle',
      { name: MADE_UP.memory },
      'deleteMemoryBody'
    );
    await tap('yesDelete');
    word('memoryDeleted');
    word('undo');
    gone('addMemory', row(MADE_UP.memory), MADE_UP.memory);
    await tap('undo');
    word('memoryBack');
    await memoryIsThere();
    picture('step-8');
  });
  const name = MADE_UP.renamed;
  await step('10 delete the project, restore it, open again', async () => {
    await settings('placeProjects');
    const ask = async () => {
      await actions(name);
      await tap('remove');
      see(
        only('deleteProjectTitle', { name }),
        `Delete the project “${name}”?`
      );
    };
    await ask();
    see(
      'Records: [1-9]\\d* · Chats: 0 · Memories: 1',
      'Records: 1 · Chats: 0 · Memories: 1'
    );
    see(within('inUseNow'), SCREEN.inUseNow.text);
    key('enter');
    await sleep(2000);
    gone('newProject', only('deleteProjectTitle', { name }), 'the question');
    see(exact(name), name);
    await ask();
    await tap('yesDelete');
    word('projectDeleted');
    word('deletedProjects');
    await tap('restore');
    word('projectRestored');
    see(exact(name), name);
    if (app.shows(only('open'), 3)) await tap('open');
    await closeSettings();
    await app.quit();
    await reopen();
    await lumen();
    await part('partRecords');
    see(row(MADE_UP.changed), MADE_UP.changed, 30);
    await part('partMemory');
    see(row(MADE_UP.memory), MADE_UP.memory, 30);
    picture('step-10');
  });
  await step('9 export the project', async () => {
    const downloads = join(homedir(), 'Downloads');
    const saved = () =>
      readdirSync(downloads).filter(
        (file) => file.startsWith(`${name} `) && file.endsWith('.json')
      );
    could(!saved().length, 'an export is there already');
    await settings('placeData');
    await tap('export');
    see(only('exportTitle', { project: name }), `Export “${name}”?`);
    see(within('exportBody'), SCREEN.exportBody.text);
    await tap('chooseWhere');
    await sleep(3000);
    key('enter');
    word('fileSaved', 30);
    const found = saved();
    must(found.length === 1, 'the exported file is not in Downloads');
    const path = join(downloads, found[0]);
    const text = readFileSync(path, 'utf8');
    let file;
    try {
      file = JSON.parse(text);
    } catch {
      throw new Stop(RED, 'the exported file is not JSON');
    }
    must(
      file.format === 'lumen-export' && file.version === 1,
      'the exported file has another format'
    );
    must(text.includes(MADE_UP.changed), `“${MADE_UP.changed}” is not in it`);
    must(!text.includes(MADE_UP.question), 'the unsent question is in it');
    rmSync(path);
    picture('step-9');
    await closeSettings();
    await app.quit();
  });
  return GREEN;
}

/** A record that was deleted and not brought back has to be found missing. */
async function control() {
  await step('a record to lose', async () => {
    await lumen();
    await part('partRecords');
    word('noRecords', 60);
    await addRecord(MADE_UP.record);
    await tap('save');
    word('recordAdded');
    must(
      !isGone(app, only('addRecord'), row(MADE_UP.record)),
      `“${MADE_UP.record}” was not added`
    );
    await click(row(MADE_UP.record), MADE_UP.record);
    await tap('remove');
    await tap('yesDelete');
    word('recordDeleted');
  });
  await step('the missing record is noticed', async () => {
    await app.quit();
    await reopen();
    await lumen();
    await part('partRecords');
    word('addRecord', 60);
    must(
      isGone(app, only('addRecord'), row(MADE_UP.record), 10),
      `“${MADE_UP.record}” is there although it was deleted`
    );
    picture('loss-seen');
    await app.quit();
  });
  return LOSS_SEEN;
}

const PARTS = { unsent, library, control };
const chosen = process.argv[2];
setTimeout(
  () =>
    step('time', () => {
      throw new Stop(NOT_TESTED, 'this took too long');
    }),
  MINUTES * 60_000
).unref();
mkdirSync(PATHS.shown, { recursive: true });
await step('part', () => could(chosen in PARTS, 'there is no such part'));
await install();
writeFileSync(PATHS.word, await PARTS[chosen]());
console.log('PASS end');
process.exit(0);
