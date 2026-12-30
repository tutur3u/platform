// Usage: steps.mjs unsent|library|control, on a hosted Mac only.
// The ten steps for the signed Canary 56. Every change is made with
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
import { assertInUse, assertThere } from './projects.mjs';
import { assertClosed, withoutQuestion } from './question.mjs';
import { exact, MADE_UP, only, row, SCREEN, typed, within } from './screen.mjs';

const KEY = { a: '0', q: '12', enter: '36', escape: '53' };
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

/** Every answer to a question ends with this, before anything else counts. */
const closed = (marker, titleKey, values = {}) =>
  assertClosed(
    app,
    marker,
    only(titleKey, values),
    SCREEN[titleKey].text.replace(/\$?\{\w+\}/u, () => Object.values(values)[0])
  );
/**
 * Return does nothing in a question whose first button is also the one for
 * Escape: Electron gives a button one key only.
 */
async function escape() {
  await sleep(1000);
  key('escape');
  await sleep(2000);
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
/**
 * The entry can stand below the edge of the window, where no click reaches it,
 * so it is searched for. `line` is a text of the page itself: the entry alone
 * says nothing about the page.
 */
async function settings(place, line) {
  const item = `${SCREEN.settings.text}…`;
  could(app.hands('menu', CANARY.name, item), `menu “${item}”`);
  await sleep(1500);
  word('search');
  // Its label has the same name and no size. The field is the largest.
  could(app.hands('at', only('search'), '40', '10'), 'click the search field');
  await sleep(1200);
  key('a', true);
  await type(typed(place));
  word(place, 60);
  await tap(place);
  word(line, 60);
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

/**
 * One step after the first start. A question of macOS can stay unseen behind a
 * step that passes, or look like a missing word, so each step ends with a look.
 */
const stage = (name, action) =>
  step(name, async () => {
    try {
      await action();
    } catch (error) {
      try {
        assertNoPrompt();
      } catch (asked) {
        if (asked.word === RED)
          throw new Stop(RED, `${asked.message}; ${error.message}`);
      }
      throw error;
    }
    assertNoPrompt();
  });

async function install() {
  await step('install and first start', async () => {
    assertFresh(CANARY);
    newKeychain();
    run('ditto', join(PATHS.opened, `${CANARY.name}.app`), CANARY.app);
    await open();
    await app.firstPage();
  });
}

/** The text stands in the field, and Command-Q asks about it. */
async function asksToQuit() {
  const text = exact(MADE_UP.question);
  must(app.isRunning(), 'the app has ended');
  see(text, MADE_UP.question);
  key('q', true);
  if (!app.shows(only('unsentTitle'), 20))
    must(
      false,
      `“${SCREEN.unsentTitle.text}” did not come: ${withoutQuestion(app, text)}`
    );
  word('unsentBody');
  word('quitAnyway');
  word('goBack');
}

/** Steps 1 to 3. */
async function unsent() {
  await stage('1 open Lumen', async () => {
    await lumen();
    word('start', 60);
    word('ask');
    word('noModel');
  });
  await stage('2 unsent text: go back', async () => {
    await fill('ask', MADE_UP.question);
    await sleep(3000);
    await asksToQuit();
    await escape();
    must(app.isRunning(), 'Escape ended the app');
    await closed(only('start'), 'unsentTitle');
    see(exact(MADE_UP.question), MADE_UP.question);
    picture('step-2');
  });
  await stage('3 unsent text: quit anyway', async () => {
    // After “Go Back” nothing may be stuck: the text is there, and it asks again.
    await asksToQuit();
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
/**
 * The list of Lumen in the sidebar has an “Add memory” too. “Back” there closes
 * that list and leaves the page open, so only the button of the page is left.
 */
async function closeList() {
  await tap('back');
  could(
    isGone(app, only('noMemories'), only('partRecords'), 3),
    'the list in the sidebar is still there'
  );
}
async function memoryIsThere() {
  see(row(MADE_UP.memory), MADE_UP.memory);
}

const newProject = () => only('newProject', { workspace: MADE_UP.workspace });
/** Every row but the one in use has its own button, named after it. */
const openButton = (name) => only('openOne', { name });

/** Steps 4 to 8, 10 and then 9. Deleting and restoring come before export. */
async function library() {
  await stage('open Lumen', async () => {
    await lumen();
    word('start', 60);
  });
  await stage('4 new project', async () => {
    await settings('placeProjects', 'projectsLine');
    await click(newProject(), 'New project');
    await fill('projectName', MADE_UP.project);
    await tap('create');
    word('projectCreated');
    assertInUse(app, MADE_UP.first, MADE_UP.project);
    await click(openButton(MADE_UP.project), `Open ${MADE_UP.project}`);
    word('projectOpened');
    assertInUse(app, MADE_UP.project, MADE_UP.first);
    picture('step-4');
  });
  const actions = (name) =>
    click(only('actionsFor', { name }), `Actions for ${name}`);
  await stage('5 rename it', async () => {
    await actions(MADE_UP.project);
    await tap('rename');
    await fill('projectName', MADE_UP.renamed, { isReplaced: true });
    await tap('saveName');
    word('projectRenamed');
    assertInUse(app, MADE_UP.renamed, MADE_UP.first);
    must(
      isGone(app, newProject(), exact(MADE_UP.project), 3),
      `“${MADE_UP.project}” is still there`
    );
    picture('step-5');
    await closeSettings();
  });
  await stage('6 add a record, with unsaved changes', async () => {
    await lumen();
    await part('partRecords');
    word('noRecords', 30);
    await addRecord(MADE_UP.record);
    await tap('cancel');
    word('unsaved');
    word('keepEditing');
    await tap('keepEditing');
    await closed(only('newRecord'), 'unsaved');
    see(exact(MADE_UP.record), MADE_UP.record);
    await tap('save');
    word('recordAdded');
    see(row(MADE_UP.record), MADE_UP.record);
    picture('step-6');
  });
  await stage('7 edit, delete and bring back', async () => {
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
    await closed(only('addRecord'), 'deleteRecordTitle', {
      name: MADE_UP.changed,
    });
    word('recordDeleted');
    word('undo');
    gone('addRecord', row(MADE_UP.changed), MADE_UP.changed);
    await tap('undo');
    word('recordBack');
    see(row(MADE_UP.changed), MADE_UP.changed);
    picture('step-7');
  });
  await stage('8 add a memory, delete and bring back', async () => {
    await part('partMemory');
    word('noMemories', 30);
    await closeList();
    await tap('addMemory');
    await fill('memoryTitle', MADE_UP.memory);
    await fill('memoryNote', MADE_UP.memoryText);
    await tap('save');
    word('memoryAdded');
    await memoryIsThere();
    await click(row(MADE_UP.memory), MADE_UP.memory);
    await click(
      only('removeMemory', { name: MADE_UP.memory }),
      `Delete “${MADE_UP.memory}”`
    );
    await question(
      'deleteRecordTitle',
      { name: MADE_UP.memory },
      'deleteMemoryBody'
    );
    await tap('yesDelete');
    await closed(only('addMemory'), 'deleteRecordTitle', {
      name: MADE_UP.memory,
    });
    word('memoryDeleted');
    word('undo');
    gone('addMemory', row(MADE_UP.memory), MADE_UP.memory);
    await tap('undo');
    word('memoryBack');
    await memoryIsThere();
    picture('step-8');
  });
  const name = MADE_UP.renamed;
  await stage('10 delete the project, restore it, open again', async () => {
    await settings('placeProjects', 'projectsLine');
    const ask = async () => {
      await actions(name);
      await tap('remove');
      see(
        only('deleteProjectTitle', { name }),
        `Delete the project “${name}”?`
      );
    };
    await ask();
    // The real numbers go into the log, whatever they are.
    const said = app.asked(
      'wait',
      '20',
      'Records: [0-9]+ · Chats: [0-9]+ · Memories: [0-9]+'
    );
    const counts = said?.match(
      /Records: \d+ · Chats: \d+ · Memories: \d+/u
    )?.[0];
    must(counts, 'the numbers of the question did not come');
    console.log(`SEEN step 10: ${counts}`);
    must(
      counts === 'Records: 1 · Chats: 0 · Memories: 1',
      `“${counts}” where 1 record, 0 chats and 1 memory belong`
    );
    see(within('inUseNow'), SCREEN.inUseNow.text);
    await escape();
    await closed(newProject(), 'deleteProjectTitle', { name });
    assertInUse(app, name, MADE_UP.first);
    await ask();
    await tap('yesDelete');
    await closed(newProject(), 'deleteProjectTitle', { name });
    word('projectDeleted');
    word('deletedProjects');
    assertInUse(app, MADE_UP.first);
    await click(only('restoreOne', { name }), `Restore ${name}`);
    word('projectRestored');
    assertThere(app, name);
    // Only the button that carries its name, so no other project is opened.
    if (!isGone(app, newProject(), openButton(name), 5)) {
      await click(openButton(name), `Open ${name}`);
      word('projectOpened');
    }
    assertInUse(app, name, MADE_UP.first);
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
  await stage('9 export the project', async () => {
    const downloads = join(homedir(), 'Downloads');
    const savedIn = (folder) =>
      readdirSync(folder).filter(
        (file) => file.startsWith(`${name} `) && file.endsWith('.json')
      );
    const saved = () => savedIn(downloads);
    could(!saved().length, 'an export is there already');
    await settings('placeData', 'dataLine');
    // The row is named “Export” too, and comes first. The button is larger.
    could(app.hands('at', only('export'), '10', '10'), 'click “Export”');
    await sleep(1200);
    see(only('exportTitle', { project: name }), `Export “${name}”?`);
    see(within('exportBody'), SCREEN.exportBody.text);
    await tap('chooseWhere');
    await sleep(3000);
    const hasWindow = app.shows('^Save$', 5);
    picture('save-window');
    // The window of macOS, not a question of the app. Return means “Save” there.
    key('enter');
    if (!app.shows(only('fileSaved'), 30))
      (hasWindow ? must : could)(
        false,
        `“${SCREEN.fileSaved.text}” did not come; a “Save” button was ${hasWindow ? '' : 'not '}seen`
      );
    await closed(only('dataLine'), 'exportTitle', { project: name });
    const found = saved();
    if (found.length !== 1) {
      // The app said it saved. Look where else a save window may stand, and
      // say what was seen, so nobody has to guess.
      const elsewhere = ['Documents', 'Desktop', ''].filter((folder) => {
        try {
          return savedIn(join(homedir(), folder)).length > 0;
        } catch {
          return false;
        }
      });
      const seen = `“${SCREEN.fileSaved.text}” was shown; files in Downloads: ${found.length}`;
      const places = elsewhere.map((one) => one || 'the home folder');
      could(
        !places.length,
        `${seen}; the file is in ${places.join(', ')}, so the save window stood elsewhere`
      );
      must(false, `${seen}; none in Documents, Desktop or the home folder`);
    }
    must(
      /^Garden 2 \d{4}-\d{2}-\d{2}\.json$/u.test(found[0]),
      'the file has another name than “Garden 2” and a date'
    );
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
  await stage('a record to lose', async () => {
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
    await closed(only('addRecord'), 'deleteRecordTitle', {
      name: MADE_UP.record,
    });
    word('recordDeleted');
  });
  await stage('the missing record is noticed', async () => {
    await app.quit();
    await reopen();
    await lumen();
    await part('partRecords');
    word('noRecords', 60);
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
