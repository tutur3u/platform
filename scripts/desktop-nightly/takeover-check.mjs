// Usage: takeover-check.mjs alone|stop|finish APP LUMEN_FOLDER NEW_FOLDER
// or: takeover-check.mjs over APP LUMEN_FOLDER NEW_FOLDER EARLIER_APP
// or: takeover-check.mjs first APP LUMEN_FOLDER NEW_FOLDER, on a
// hosted Mac only. Copies the data of a separate Lumen into the signed app, as
// a person does. Every entry is made up.
// "alone" does all of it on a Mac without Lumen: it makes the data, says "Not
// now", tries it with a full disk, ends the app during a copy, cancels one, ends
// the process that copies, ends the app twice before anybody has seen the copy,
// opens this app's own Lumen once and enters an AI key there, finishes a copy
// and goes back to Lumen. Last, a click in Lumen while both have data copies
// nothing. What an earlier check left goes aside.
// "stop" and "finish" follow a click in Lumen, which opens the app: one ends it
// during the copy, the other lets it finish. A copy that is over in a moment
// can't be stopped, so Lumen needs a file of a few gigabytes for "stop".
// "over" is for an APP that copies nothing any more. It takes the place of
// EARLIER_APP, which could, in each state that one leaves behind: never copied,
// ended during a copy, a copy that nobody has seen, one that was set aside, and
// one that is in use. It is copied there, so this is no test of the updater.
// "first" is the very first start of an APP that copies nothing, on a Mac that
// has a separate Lumen with data and never had Tuturuuu. An app that copies
// fails it at "first 3 (it asks about copying)", where it ends, and nowhere else.
// The log is public: it gets the short name of each check, PASS or FAIL, and
// for some a number or a fixed word. NEW_FOLDER keeps nothing worth uploading.
import { randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { assertInfo, DATA_NAME, readInfo } from './app-info.mjs';
import { addRecord, answersFromIt, call, hasRecord } from './lumen-use.mjs';
import { assertSignatures, TEAM } from './signature.mjs';
import {
  aLargeFile,
  app,
  check,
  CHOICES,
  choicesIn,
  choose,
  copiers,
  copies,
  COPY_ITEM,
  data,
  earlier,
  emptyDisk,
  enterKey,
  entriesOf,
  failed,
  filesOf,
  fillDisk,
  filler,
  FILLER,
  finishes,
  folder,
  given,
  halves,
  handover,
  hands,
  hasKey,
  inBackground,
  inLumen,
  isAsking,
  isInBrowser,
  isPaused,
  isPlaced,
  keychain,
  keysThere,
  last,
  later,
  MINUTES,
  newKeychain,
  note,
  old,
  older,
  ours,
  part,
  processesOf,
  read,
  readsKey,
  result,
  run,
  sayFields,
  SAYS,
  SERVICE,
  sessionIn,
  setAside,
  Started,
  stopHalfway,
  stopUnseen,
  sumsOf,
  support,
  theirs,
  tracesOf,
  until,
  works,
} from './takeover-use.mjs';

/** Opens the Lumen in the app, which nobody has used since `alone` began it. */
async function openHere(started) {
  check('both 1', started.menu('Go', 'Lumen'));
  check('both 2', started.shows(SAYS.left, 60));
  check('both 3', started.press('^Open Lumen here anyway$'));
  const session = await until(120, () => sessionIn(data));
  if (!session) throw new Error('The empty Lumen does not start');
  return session;
}

/** Both have data of their own, so a click in Lumen copies nothing. */
async function bothHaveData() {
  renameSync(data, join(folder, 'copied'));
  rmSync(note);
  let started = await Started.open();
  // Without any data here, the app asks first.
  const isAsked = started.shows(SAYS.question, 60);
  check('both 0', isAsked && started.press('^Not now$'));
  let session = await openHere(started);
  const key = await enterKey(session, 'Third');
  check('both 4', key.status < 300, `${key.status}`);
  // Lumen refuses this one, and notes that somebody wanted to change something.
  const values = { 'default.ask.model': 'made-up' };
  const model = await call(session, 'PUT', 'settings', { values });
  check('both 5', model.status !== 404, `${model.status}`);
  await started.quit();
  const chosen = tracesOf(data);
  started = await Started.open();
  check('both 6', started.menu('File', 'Copy data from Lumen…'));
  check('both 7', started.shows(SAYS.hasOwn, 60) && started.press('^OK$'));
  check('both 8', tracesOf(data) === chosen);

  check('both 9', started.menu('Go', 'Lumen'));
  session = await until(120, () => sessionIn(data));
  if (!session) throw new Error('Lumen does not open again');
  const { list, code } = await addRecord(session);
  check('both 10', list !== null, code);
  await started.quit();
  const [before, mine] = [tracesOf(theirs), entriesOf(data)];

  const id = randomUUID();
  mkdirSync(handover, { recursive: true });
  rmSync(result, { force: true });
  const asked = join(handover, 'from-lumen.json');
  const made = new Date().toISOString();
  const wish = { form: 1, id, lumen: '0.7.2', data: theirs, format: 23, made };
  writeFileSync(asked, JSON.stringify(wish), { mode: 0o600 });
  sayFields('from-lumen', asked);
  started = await Started.open();
  check('both 11', started.shows(SAYS.hasOwn, 60));
  check('both 12', started.press('^OK$'));
  check('both 13', Boolean(await until(10, () => existsSync(result))));
  sayFields('result', result);
  const answer = JSON.parse(readFileSync(result, 'utf8'));
  check('both 14', answer.id === id);
  check('both 15', answer.state === 'failed' && answer.records === 0);
  check('both 16', tracesOf(theirs) === before && halves().length === 0);
  session = await until(120, () => sessionIn(data));
  if (!session) throw new Error('Lumen does not open after the click');
  check('both 17', await hasRecord(session, list));
  await started.quit();
  check('both 18', entriesOf(data) === mine);
  check('both 19', tracesOf(theirs) === before);
}

/**
 * Lumen could not reach the keychain when a key was removed. The app says so
 * instead of copying, and the person ends that removal in its Lumen.
 */
async function removesLater(slot, keys) {
  const waiting = () => {
    const path = join(data, 'key-removals.json');
    return JSON.parse(readFileSync(path, 'utf8')).removals.length;
  };
  const first = await inLumen((session) => call(session, 'DELETE', slot), data);
  check('waits 1', waiting() === 1, `${first.status}`);
  check('waits 2', keysThere() !== keys);
  const started = await Started.open();
  check('waits 3', started.menu('File', 'Copy data from Lumen…'));
  check('waits 4', started.shows(SAYS.removing, 60) && started.press('^OK$'));
  check('waits 5', started.menu('Go', 'Lumen'));
  check('waits 6', started.shows(SAYS.left, 60));
  check('waits 7', started.press('^Open Lumen here anyway$'));
  const session = await until(120, () => sessionIn(data));
  if (!session) throw new Error('The Lumen with the removal does not open');
  const { status } = await call(session, 'DELETE', slot);
  check('waits 8', status < 300, `${status}`);
  check('waits 9', waiting() === 0 && keysThere() === keys);
  await started.quit();
}

async function alone() {
  if (existsSync(old)) throw new Error('There is a Lumen on this Mac');
  const own = join(support, DATA_NAME);
  if (processesOf(app).length > 0) throw new Error('The app is running');
  if (existsSync(own)) renameSync(own, join(folder, 'earlier'));
  newKeychain();
  // An entry as the separate Lumen would have it, under the same service.
  const account = '0123456789abcdef:openai:0123456789abcdef';
  const entry = ['-s', SERVICE, '-a', account, '-w', 'made-up'];
  run('security', 'add-generic-password', ...entry, keychain);
  const list = await inLumen(async (session) => {
    const made = await addRecord(session);
    check('data 1', made.list !== null, made.code);
    const answer = await answersFromIt(session);
    check('data 2', answer.passed, answer.code);
    const { value } = await call(session, 'POST', 'workspaces', {
      name: 'Nhà bếp',
      project: 'Bếp ăn',
    });
    check('data 3', Boolean(value?.id));
    // A list with a file in the second project too.
    const inSecond = (path, body) =>
      call(session, 'POST', path, body, 30_000, value?.id);
    const second = await inSecond('collections', {
      name: 'Việc cần làm',
      fields: [{ key: 'title', label: 'Title', type: 'text' }],
    });
    const kept = await inSecond('data/raw', {
      collectionId: second.value?.id,
      source: 'file',
      name: 'Ghi chú.txt',
      value: Buffer.from('Mua gạo').toString('base64'),
    });
    check('data 4', Boolean(value?.id && kept.value?.input), `${kept.status}`);
    const chosen = await choose(session, CHOICES[0]);
    check('data 6', chosen.status < 300, `${chosen.status}`);
    return made.list;
  });
  aLargeFile();
  check('data 5', /^projects\/[^\n]*\/raw\//mu.test(filesOf(theirs)));
  mkdirSync(join(older, 'Lumen/data'), { recursive: true });
  writeFileSync(join(older, 'Lumen/data/lumen.db'), 'of the older one');
  const [before, olderBefore] = [tracesOf(theirs), tracesOf(older)];

  // The first start offers it, and does nothing without a yes.
  let started = await Started.open();
  check('offer 1', started.shows(SAYS.question, 60));
  check('offer 2', started.shows(SAYS.plain));
  check('offer 3', !existsSync(ours));
  check('offer 4', started.press('^Not now$'));
  check('offer 5', Boolean(await until(5, () => existsSync(later))));
  check('offer 6', started.press('^Start on this Mac$'));
  await started.quit();
  started = await Started.open();
  check('offer 7', !started.shows(SAYS.question, 15));
  check('offer 8', !existsSync(data));

  // A full disk. The menu asks again.
  check('full 1', fillDisk());
  check('full 2', started.menu('File', 'Copy data from Lumen…'));
  check('full 3', started.agrees());
  check('full 4', started.shows(SAYS.full, 30));
  emptyDisk();
  check('full 5', !existsSync(data) && halves().length === 0);
  check('full 6', tracesOf(theirs) === before);

  // The app ends during the copy, as in a power cut.
  check('stop 0', started.press('^Try again$') && started.agrees());
  await stopHalfway('stop', started);

  // The next start clears the half away and asks again.
  started = await Started.open();
  check('again 1', started.shows(SAYS.question, 60));
  check('again 2', halves().length === 0 && !existsSync(data));
  check('again 3', started.press('^Copy$'));
  check('cancel 1', Boolean(await copies(30)));
  check('cancel 2', started.press('^Cancel$'));
  check('cancel 3', started.shows(SAYS.cancelled));
  check('cancel 4', halves().length === 0 && !existsSync(data));

  // The process that copies ends alone.
  check('apart 1', started.press('^Try again$') && started.agrees());
  check('apart 2', Boolean(await copies(30)));
  const [copier] = copiers();
  check('apart 3', Boolean(copier));
  if (copier) process.kill(copier, 'SIGKILL');
  check('apart 4', started.shows(SAYS.failed));
  check('apart 5', halves().length === 0 && !existsSync(data));
  check('apart 6', tracesOf(theirs) === before);

  check('again 4', started.press('^Try again$') && started.agrees());
  started = await stopUnseen('placed', started, false, '^Copy$');
  started = await stopUnseen('opening', started, true, '^Not now$');

  // After "Not now", Lumen's page says what an empty start means.
  check('left 1', started.menu('Go', 'Lumen'));
  check('left 2', started.shows(SAYS.left, 60));
  check('left 3', !existsSync(join(data, 'lumen.db')));

  // Lumen here was opened once, and nobody has put anything into it.
  check('unused 1', started.press('^Open Lumen here anyway$'));
  check('unused 2', Boolean(await until(120, () => sessionIn(data))));
  check('unused 3', started.shows(SAYS.lumen, 30));
  // Its page takes over what the engine keeps, and has it in the browser then.
  const empty = await until(30, () => sessionIn(data));
  if (!empty) throw new Error('The empty Lumen does not answer');
  const chosen = await choose(empty, CHOICES[1]);
  check('choice 1', chosen.status < 300, `${chosen.status}`);
  // A key that is gone again leaves nothing behind that stops the copy.
  const gone = await enterKey(empty, 'Gone');
  const slot = `keys/openai/slots/${gone.value?.id}`;
  check('gone 1', (await hasKey(empty)) && keysThere().includes('\n'));
  const taken = await call(empty, 'DELETE', slot);
  check('gone 2', taken.status < 300, `${taken.status}`);
  check('gone 3', !(await hasKey(empty)) && keysThere() === account);
  // Nobody has put data into it with a key either.
  const first = await enterKey(empty, 'First');
  check('key 1', first.status < 300, `${first.status}`);
  check('key 2', (await hasKey(empty)) && (await readsKey(empty)));
  const keys = keysThere();
  check('key 3', keys.split('\n').length === 2 && keys.includes(account));
  // Its page and its work in the background have time to do what they do.
  await sleep(60_000);
  await started.quit();
  started = await Started.open();
  check('choice 2', started.menu('Go', 'Lumen'));
  // Before anybody can choose a model there, which would end the way to copy.
  check('left 4', started.shows(SAYS.left, 60));
  check('left 5', started.press('^Open Lumen here anyway$'));
  check('choice 3', started.shows(SAYS.lumen, 60));
  await started.quit();
  check('choice 4', isInBrowser(CHOICES[1]));

  // The app ends when the copy has its place: the folder with the key is back.
  let mine = tracesOf(data);
  started = await Started.open();
  check('key 4', started.menu('File', 'Copy data from Lumen…'));
  check('key 5', started.agrees());
  check('key 6', Boolean(await until(300, isPlaced, 5)));
  process.kill(started.pid, 'SIGKILL');
  check('key 7', isPlaced());
  await until(15, () => processesOf(app).length === 0);
  const kept = setAside();
  started = await Started.open();
  check('key 8', started.shows(SAYS.question, 60));
  check('key 9', tracesOf(data) === mine && !existsSync(note));
  check('key 18', setAside() === kept + 1);
  check('key 10', started.press('^Not now$'));
  check('key 11', started.menu('Go', 'Lumen'));
  check('left 6', started.shows(SAYS.left, 60));
  check('left 7', started.press('^Open Lumen here anyway$'));
  const back = await until(120, () => sessionIn(data));
  if (!back) throw new Error('The Lumen with the key does not open');
  check('key 12', (await hasKey(back)) && (await readsKey(back)));
  const extra = await enterKey(back, 'Waiting');
  await started.quit();
  await removesLater(`keys/openai/slots/${extra.value?.id}`, keys);
  mine = tracesOf(data);
  started = await Started.open();
  check('unused 4', started.menu('File', 'Copy data from Lumen…'));
  check('unused 5', started.agrees());
  await finishes('copy', started);
  check('copy 10', tracesOf(theirs) === before);
  const earlier = readdirSync(ours).filter((n) => n.startsWith('data.before-'));
  check('copy 11', earlier.length === 1);
  check('key 13', tracesOf(join(ours, earlier[0] ?? '')) === mine);

  // Something new here stays here, and nobody asks again.
  const session = await until(30, () => sessionIn(data));
  if (!session) throw new Error('The engine does not answer');
  // The page sends what the copy lacks as soon as it opens.
  check('choice 5', started.shows(SAYS.lumen, 60));
  await sleep(5_000);
  const copied = await choicesIn(session);
  check('choice 6', copied[CHOICES[0][0]] === CHOICES[0][1]);
  check('choice 7', !(CHOICES[1][0] in copied));
  // The key from before is not used here, and only new ones are removed.
  check('key 14', !(await hasKey(session)) && keysThere() === keys);
  const second = await enterKey(session, 'Second');
  check('key 15', second.status < 300 && (await hasKey(session)));
  const isRead = await readsKey(session);
  let choice = await inBackground(session);
  check('allow 1', isRead && choice === 'allowed', choice);
  const ended = await call(session, 'DELETE', 'keys/openai/allow');
  choice = await inBackground(session);
  check('allow 2', ended.status < 300 && choice === 'withdrawn', choice);
  const path = `keys/openai/slots/${second.value?.id}`;
  const removed = await call(session, 'DELETE', path);
  check('key 16', removed.status < 300, `${removed.status}`);
  check('key 17', !(await hasKey(session)) && keysThere() === keys);
  check('here 1', await hasRecord(session, list));
  const added = await call(session, 'POST', `collections/${list}/records`, {
    data: { title: 'Only here' },
  });
  check('here 2', added.status < 300, `${added.status}`);
  await started.quit();
  started = await Started.open();
  check('here 3', !started.shows(SAYS.question, 5));
  await started.quit();

  // The way back.
  check('back 1', tracesOf(theirs) === before);
  check('back 2', await inLumen((there) => hasRecord(there, list)));
  check('older 1', tracesOf(older) === olderBefore);

  await bothHaveData();
  check('both 20', !isAsking());
}

async function afterClick() {
  const started = await Started.find(120);
  // The click alone copies nothing: this app says first what it will do.
  check('ask 1', started.shows(SAYS.question, 60));
  check('ask 2', started.shows(SAYS.plain));
  check('ask 3', halves().length === 0 && !existsSync(join(data, 'lumen.db')));
  check('ask 4', started.press('^Copy$'));
  if (part === 'stop') {
    await stopHalfway('stop', started);
    check('stop 5', !existsSync(join(data, 'lumen.db')));
    return;
  }
  await finishes('copy', started);
  const answer = await until(10, () => existsSync(result));
  const { state, records } = answer
    ? JSON.parse(readFileSync(result, 'utf8'))
    : {};
  check('answer 1', state === 'copied', `${state}`);
  const count = 'SELECT count(*) AS n FROM records WHERE deleted = 0';
  const first = read(join(theirs, 'lumen.db'), (db) => db.prepare(count).get());
  check('answer 2', records >= first.n && first.n > 0, `${records}`);
}

/** One of the two signed apps gets the place that both have in turn. */
function installs(from) {
  if (processesOf(app).length > 0) throw new Error('The app is running');
  rmSync(app, { recursive: true, force: true });
  run('ditto', from, app);
}

/** As the button in Lumen leaves it. */
function clickInLumen() {
  const id = randomUUID();
  mkdirSync(handover, { recursive: true });
  rmSync(result, { force: true });
  const made = new Date().toISOString();
  const wish = { form: 1, id, lumen: '0.7.2', data: theirs, format: 23, made };
  const path = join(handover, 'from-lumen.json');
  writeFileSync(path, JSON.stringify(wish), { mode: 0o600 });
  return id;
}
/** macOS checks the whole app before the answer comes. */
async function isAnswered(id, state, records) {
  if (!(await until(60, () => existsSync(result)))) return false;
  const answer = JSON.parse(readFileSync(result, 'utf8'));
  return (
    answer.id === id && answer.state === state && answer.records === records
  );
}

/** The earlier app starts as if it had never had anything of Lumen. */
function beginAgain(name) {
  if (existsSync(ours)) renameSync(ours, join(folder, `after-${name}`));
  rmSync(later, { force: true });
  installs(earlier);
}

/** The earlier app ends when its copy has a place and nobody has seen it. */
async function endsUnseen(name) {
  const started = await Started.open();
  check(`${name} 1`, started.agrees());
  check(`${name} 2`, Boolean(await until(300, isPlaced, 5)));
  process.kill(started.pid, 'SIGKILL');
  // Otherwise it was open already, and this shows nothing.
  check(`${name} 3`, isPlaced());
  const isGone = () => processesOf(app).length === 0;
  if (!(await until(15, isGone))) throw new Error('The app is still there');
}

/**
 * No copy is in use, so the app without the copy takes nothing over: it says
 * where the data is, answers a click in Lumen with that, and can begin empty.
 */
async function saysWhereItIs(name, list) {
  const before = tracesOf(theirs);
  const id = clickInLumen();
  installs(given);
  let started = await Started.open();
  check(`${name} over 1`, await isAnswered(id, 'failed', 0));
  check(`${name} over 2`, started.menu('Go', 'Lumen'));
  check(`${name} over 3`, started.shows(SAYS.left, 60));
  check(`${name} over 4`, started.shows(SAYS.cannot));
  check(`${name} over 5`, !started.shows(SAYS.question, 5));
  check(`${name} over 6`, !started.item(...COPY_ITEM));
  check(`${name} over 7`, halves().length === 0 && !existsSync(note));
  check(`${name} over 8`, !existsSync(join(data, 'lumen.db')));
  check(`${name} over 9`, started.press('^Open Lumen here anyway$'));
  let session = await until(120, () => sessionIn(data));
  if (!session) throw new Error('The empty Lumen does not start');
  check(`${name} over 10`, !(await hasRecord(session, list)));
  const own = await addRecord(session);
  check(`${name} over 11`, own.list !== null, own.code);
  await started.quit();

  // What a person has begun here opens again without that page.
  started = await Started.open();
  check(`${name} over 12`, started.menu('Go', 'Lumen'));
  check(`${name} over 13`, started.shows(SAYS.lumen, 60));
  session = await until(30, () => sessionIn(data));
  if (!session) throw new Error('Lumen does not open again');
  check(`${name} over 14`, await hasRecord(session, own.list));
  await started.quit();
  check(`${name} over 15`, tracesOf(theirs) === before);
}

/** The copy that a person already works with goes on as if nothing were new. */
async function goesOn(list) {
  beginAgain('aside');
  const before = tracesOf(theirs);
  let started = await Started.open();
  check('used 0', started.agrees());
  await finishes('used', started);
  let session = await until(30, () => sessionIn(data));
  if (!session) throw new Error('The engine does not answer');
  const records = `collections/${list}/records`;
  const adds = async (title) =>
    (await call(session, 'POST', records, { data: { title } })).status;
  const count = async () =>
    (await call(session, 'GET', records)).value?.records?.length;
  let status = await adds('Only here');
  check('used 10', status < 300, `${status}`);
  ({ status } = await enterKey(session, 'Only here'));
  check('used 11', status < 300 && (await hasKey(session)), `${status}`);
  await started.quit();
  const [entries, files] = [entriesOf(data), filesOf(data)];
  const { id: copy, records: copied } = JSON.parse(readFileSync(note, 'utf8'));

  const id = clickInLumen();
  installs(given);
  started = await Started.open();
  check('used over 1', copied > 0 && (await isAnswered(id, 'copied', copied)));
  check('used over 2', started.menu('Go', 'Lumen'));
  check('used over 3', started.shows(SAYS.lumen, 60));
  check('used over 4', !started.shows(SAYS.question, 5));
  check('used over 5', !started.item(...COPY_ITEM));
  session = await until(30, () => sessionIn(data));
  if (!session) throw new Error('The copy does not open');
  check('used over 6', (await count()) === 2);
  check('used over 7', (await hasKey(session)) && (await readsKey(session)));
  await started.quit();
  check('used over 8', entriesOf(data) === entries && filesOf(data) === files);
  check('used over 9', isPaused(data));
  check('used over 10', JSON.parse(readFileSync(note, 'utf8')).id === copy);

  started = await Started.open();
  check('used over 11', started.menu('Go', 'Lumen'));
  session = await until(120, () => sessionIn(data));
  if (!session) throw new Error('The copy does not open again');
  status = await adds('Later');
  check('used over 12', status < 300 && (await count()) === 3, `${status}`);
  await started.quit();
  check('used over 13', setAside() === 0);
  check('used over 14', tracesOf(theirs) === before);
}

async function over() {
  for (const path of [old, join(support, DATA_NAME)])
    if (existsSync(path)) throw new Error('This Mac has data already');
  assertInfo(readInfo(given));
  for (const path of [earlier, given]) await assertSignatures(path, TEAM);
  const [first, next] = [earlier, given].map((path) =>
    Number(readInfo(path).CFBundleVersion)
  );
  check('apps 1', first < next, `${first} and ${next}`);
  // Only an app that copies tells Lumen which data it can take.
  const canCopy = (path) =>
    existsSync(join(path, 'Contents/Resources/lumen-takeover.json'));
  check('apps 2', canCopy(earlier) && !canCopy(given));
  newKeychain();
  installs(earlier);
  const { list, code } = await inLumen(addRecord);
  check('data 1', list !== null, code);
  aLargeFile();

  let started = await Started.open();
  check('never 1', started.shows(SAYS.question, 60));
  check('never 2', started.press('^Not now$'));
  check('never 3', started.press('^Start on this Mac$'));
  // It would be found here if the other app had it too.
  check('never 4', started.item(...COPY_ITEM));
  await started.quit();
  await saysWhereItIs('never', list);

  beginAgain('never');
  started = await Started.open();
  check('half 0', started.agrees());
  await stopHalfway('half', started);
  check('half 5', halves().length === 1);
  await saysWhereItIs('half', list);
  check('half 6', setAside() === 0);
  // From here on a copy may be over in a moment, but still has a file.
  rmSync(join(theirs, 'uploads/made-up.zip'));
  writeFileSync(join(theirs, 'uploads/small.zip'), 'made up');
  check('data 2', filesOf(theirs) !== '');

  beginAgain('half');
  await endsUnseen('placed');
  await saysWhereItIs('placed', list);
  const asides = () =>
    readdirSync(ours).filter((name) => name.startsWith('data.aside-'));
  const isWhole = () =>
    asides().length === 1 &&
    entriesOf(join(ours, asides()[0])) === entriesOf(theirs);
  check('placed 4', isWhole());

  beginAgain('placed');
  await endsUnseen('aside');
  started = await Started.open();
  check('aside 4', started.shows(SAYS.question, 60));
  check('aside 5', isWhole());
  check('aside 6', started.press('^Not now$'));
  await started.quit();
  const kept = tracesOf(join(ours, asides()[0] ?? ''));
  await saysWhereItIs('aside', list);
  check('aside 7', isWhole());
  check('aside 8', tracesOf(join(ours, asides()[0] ?? '')) === kept);

  await goesOn(list);
  check('back 1', await inLumen((there) => hasRecord(there, list)));
  check('back 2', !isAsking());
}

/** The app has never been on this Mac, and the separate Lumen has data. */
async function first() {
  const own = join(support, DATA_NAME);
  const isNew = () => !existsSync(own);
  if (existsSync(old) || !isNew()) throw new Error('This Mac has data already');
  await assertSignatures(app, TEAM);
  const version = `${readInfo(app).CFBundleShortVersionString}`;
  check('first 1', /^\d+\.\d+\.\d+$/u.test(version), version);
  newKeychain();
  const { list, code } = await inLumen(addRecord);
  check('data 1', list !== null, code);
  mkdirSync(join(theirs, 'uploads'), { recursive: true });
  writeFileSync(join(theirs, 'uploads/small.zip'), 'made up');
  check('data 2', filesOf(theirs) !== '');
  const [before, sums] = [tracesOf(old), sumsOf(old)];
  check('first 2', isNew());

  const started = await Started.open();
  // An app that copies asks within this time, before anybody presses anything.
  const isAsked = started.shows(SAYS.question, 60);
  const asked = isAsked ? 'it asks about copying' : 'no question';
  check('first 3', !isAsked, asked);
  if (isAsked) {
    // Answered as in "alone", because nobody has quit it with a question open.
    check('asked 1', started.press('^Not now$'));
    check('asked 2', started.press(SAYS.start));
    return started.quit();
  }
  // Without its page, the missing question would show nothing.
  check('first 4', started.shows(SAYS.start, 60));
  check('first 5', started.press(SAYS.start));
  const hasItem = started.item(...COPY_ITEM);
  check('first 6', !hasItem, hasItem ? 'the menu can copy' : 'no menu entry');

  check('first 7', started.menu('Go', 'Lumen'));
  check('first 8', started.shows(SAYS.left, 60));
  const isSaid = started.shows(SAYS.cannot);
  check('first 9', isSaid, isSaid ? 'it cannot copy' : 'not said');
  // Nothing has begun before the click, not even an empty Lumen.
  await sleep(5_000);
  const isEmpty = !existsSync(join(data, 'lumen.db'));
  check('first 10', isEmpty && halves().length === 0);
  check('first 11', started.press('^Open Lumen here anyway$'));
  const session = await until(120, () => sessionIn(data));
  if (!session) throw new Error('The empty Lumen does not start');
  check('first 12', started.shows(SAYS.lumen, 60));
  await started.quit();
  // Records, files and chats of every project. A new Lumen has one project.
  const made = JSON.parse(entriesOf(data)).map(([, parts]) =>
    parts.slice(0, 3).flat()
  );
  const count = made.flat().length;
  check('first 13', made.length > 0 && count === 0, `${count} entries`);
  check('first 14', !existsSync(note) && halves().length === 0);
  // Names, sizes, times and checksums of the whole folder of the other app.
  check('first 15', tracesOf(old) === before);
  check('first 16', sumsOf(old) === sums);
  check('first 17', await inLumen((there) => hasRecord(there, list)));
  check('first 18', !isAsking());
}

async function main() {
  mkdirSync(folder);
  const source = join(import.meta.dirname, 'hands.swift');
  run('swiftc', '-O', source, '-o', hands);
  writeFileSync(`${filler}.swift`, FILLER);
  run('swiftc', '-O', `${filler}.swift`, '-o', filler);
  if (!works(hands, 'trusted')) throw new Error('This Mac lets nobody press');
  if (part === 'alone') await alone();
  else if (part === 'stop' || part === 'finish') await afterClick();
  else if (part === 'over') await over();
  else if (part === 'first') await first();
  else throw new Error('Unknown part');
  check('app 1', works('codesign', '--verify', '--deep', '--strict', app));
}

// An error names commands, files and what they said. The log gets its line.
const stopped = new Promise((_, reject) => {
  process.on('uncaughtException', reject);
  setTimeout(reject, MINUTES * 60_000, new Error('This took too long'));
});
const begun = Date.now();
await Promise.race([main(), stopped])
  .then(
    () => check('end', true, `${Math.round((Date.now() - begun) / 1000)} s`),
    (error) => {
      const line = /takeover-check\.mjs:(\d+)/u.exec(error?.stack ?? '')?.[1];
      check('end', false, `after ${last}, line ${line ?? 'unknown'}`);
    }
  )
  .finally(emptyDisk);
process.exit(failed ? 1 : 0);
