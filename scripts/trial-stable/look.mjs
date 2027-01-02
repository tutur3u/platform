// Usage: look.mjs APP DUMP. Goes through the pages of an app that `app.mjs`
// made, with made-up entries, and keeps what each page shows. Nothing stops it
// early: every step says whether it worked, so one run answers all of them.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  assertFresh,
  assertNoPrompt,
  newKeychain,
  note,
  PATHS,
  picture,
  run,
  Started,
  until,
} from '../desktop-canary/signed-use/mac.mjs';
import { addFile } from '../desktop-nightly/lumen-offline.mjs';
import {
  addProject,
  addRecord,
  answersFromIt,
  answersOnPage,
  call,
  keyPlace,
  readKey,
  saveKey,
} from '../desktop-nightly/lumen-use.mjs';
import { TARGET } from '../desktop-stable/made-up.mjs';

const [app, dump] = process.argv.slice(2);
mkdirSync(PATHS.shown, { recursive: true });
let started;
let session;
let failures = 0;
let number = 0;
const key = (code, ...more) => run(PATHS.hands, 'key', code, ...more);
const type = (text) => run(PATHS.hands, 'type', text);
/** Picture and text of everything that the app shows now. */
function look(name) {
  number += 1;
  const { stdout } = spawnSync(dump, [String(started.pid)], {
    encoding: 'utf8',
    timeout: 60_000,
  });
  const at = String(number).padStart(2, '0');
  writeFileSync(join(PATHS.shown, `page-${at}-${name}.txt`), stdout ?? '');
  picture(`page-${at}-${name}`);
}
async function part(name, action) {
  try {
    const said = await action();
    console.log(`OK   ${name}${said ? `: ${said}` : ''}`);
  } catch (error) {
    failures += 1;
    console.log(`MISS ${name}: ${error?.message ?? error}`);
    note(`${name}: ${error?.stack ?? error}`);
  }
  try {
    look(name.replace(/[^a-z0-9]+/giu, '-').toLowerCase());
  } catch (error) {
    console.log(`     no picture of ${name}: ${error?.message}`);
  }
}
const must = (isDone, what) => {
  if (!isDone) throw new Error(`could not: ${what}`);
};
const hands = (...args) => must(started.hands(...args), args.join(' '));
const shows = (pattern, seconds = 20) =>
  must(started.shows(pattern, seconds), `see ${pattern}`);
const closeOffer = () => {
  if (started.shows('^Not Now$', 0)) started.hands('press', '^Not Now$');
};
const LUMEN = join(TARGET.data, 'Lumen/data');
const files = (folder) => {
  try {
    return readdirSync(folder, { recursive: true }).join(' ');
  } catch (error) {
    return error.code;
  }
};
const copies = () =>
  files(join(TARGET.data, 'This Mac'))
    .split(' ')
    .filter((path) => path.includes('copies/'))
    .join(' ');

await part('start', async () => {
  assertFresh(TARGET);
  newKeychain();
  run('ditto', app, TARGET.app);
  started = await Started.open(TARGET);
  await started.firstPage();
});
if (!started) process.exit(1);

await part('settings', () => {
  hands('menu', 'Tuturuuu', 'Settings…');
  shows('^API Keys$', 30);
});
for (const name of [
  'API Keys',
  'Models',
  'Chat',
  'Memory',
  'Skills',
  'Library',
  'Projects',
  'Datasets',
  'Data',
  'Backups',
  'History',
  'Profiles',
  'Updates',
])
  await part(`settings ${name}`, async () => {
    hands('press', `^${name}$`);
    await sleep(4000);
  });
await part('leave settings', () => hands('press', '^Close$'));

await part('a task', async () => {
  closeOffer();
  hands('menu', 'Go', 'Tasks');
  shows('^New list$', 30);
  await sleep(1500);
  hands('click', '^Add a task$');
  type('Buy rice');
  shows('^Buy rice$', 5);
  key('36');
  await sleep(2000);
  return `copies ${copies()}`;
});
await part('the reminder', () => {
  const before = started.asked('item', 'File', 'Remind me to export');
  hands('menu', 'File', 'Remind me to export');
  return `${before} ${started.asked('item', 'File', 'Remind me to export')}`;
});

await part('chat', async () => {
  closeOffer();
  hands('menu', 'Go', 'Mira');
  shows('^Ask a question$', 90);
});
await part('engine', async () => {
  const read = (file) => readFileSync(join(LUMEN, file), 'utf8');
  const note = JSON.parse(
    await until(60, () => {
      try {
        return read('lumen.pid');
      } catch {
        return null;
      }
    })
  );
  session = {
    origin: `http://127.0.0.1:${note.port}`,
    secret: read('session-token').trim(),
  };
  const closed = await fetch(`${session.origin}/api/meta`);
  const meta = await call(session, 'GET', 'meta');
  const list = run(
    ...['env', 'TZ=UTC', 'LC_ALL=C', 'ps', '-axww'],
    ...['-o', 'pid=,ppid=,lstart=,args=']
  )
    .split('\n')
    .filter((line) => line.includes('/Applications/Tuturuuu'))
    .join('\n');
  return `${JSON.stringify(note)} ${closed.status} ${JSON.stringify(meta)}\n${list}`;
});
await part('ask without a model', async () => {
  hands('front');
  hands('on', '10', '^Ask a question$');
  type('How much rice is in stock?');
  await sleep(1000);
  look('question-typed');
  key('48');
  const isSend = started.hands('on', '5', '^Send$');
  key('36');
  await sleep(5000);
  return `Tab goes to Send: ${isSend}, focus ${started.asked('modelFocus')}`;
});
await part('show how', async () => {
  shows('^Chat needs an AI model on this Mac$', 5);
  hands('click', '^Show how$');
  await sleep(2500);
  return `focus ${started.asked('modelFocus')}`;
});
await part('download a model', async () => {
  hands('click', '^Download a model$');
  await sleep(4000);
});
await part('back to the question', async () => {
  if (started.shows('^Close$', 1)) hands('press', '^Close$');
  hands('menu', 'Go', 'Mira');
  await sleep(3000);
  const isThere = started.hands(
    ...['focus', '5', '^How much rice is in stock\\?$']
  );
  return `the question stayed: ${isThere}`;
});
await part('records and projects', async () => {
  const { list, code } = await addRecord(session);
  const made = await addProject(session);
  const second = await addRecord(session, made.project);
  return `${list} ${code} ${JSON.stringify(made)} ${second.code}`;
});
for (const [name, method, path, body] of [
  ['keys before', 'GET', 'keys'],
  [
    'an older memory call',
    'POST',
    'mind/capture',
    { text: 'The shop opens at seven.', as: 'memory' },
  ],
  ['studio', 'GET', 'studio'],
  ['local providers', 'GET', 'local-providers'],
  ['workspaces', 'GET', 'workspaces'],
])
  await part(`call ${name}`, async () =>
    JSON.stringify(await call(session, method, path, body)).slice(0, 900)
  );
await part('call a memory', async () => {
  const { value } = await call(session, 'GET', 'studio');
  const saved = await call(session, 'POST', 'studio/entries', {
    ...{ revision: value.revision, kind: 'memory' },
    ...{ title: 'Opening hours', body: 'The shop opens at seven.' },
  });
  return JSON.stringify(saved).slice(0, 400);
});
await part('call a file', async () => JSON.stringify(await addFile(session)));
await part('call an answer on the page', async () => {
  const isAnswered = await answersOnPage(session, async () => {
    look('model-came');
    // The list of models is read again when it is opened.
    if (started.shows('^Show how$', 2)) started.hands('click', '^Show how$');
    await sleep(6000);
    look('model-found');
    key('53');
    await sleep(1000);
    look('menu-closed');
    hands('click', '^Ask a question$');
    if (!started.hands('focus', '5', '^How much rice is in stock\\?$')) {
      console.log('     the question was typed again');
      type('How much rice is in stock?');
    }
    key('48');
    const isSend = started.hands('on', '5', '^Send$');
    console.log(`     Send has the keys: ${isSend}`);
    look('send-has-the-keys');
    if (!isSend) hands('click', '^Ask a question$');
    key('36');
    await sleep(8000);
    look('sent');
  });
  must(isAnswered, 'get an answer on the page');
});
await part('call an answer', async () =>
  JSON.stringify(await answersFromIt(session))
);
await part('call chats', async () =>
  JSON.stringify((await call(session, 'GET', 'chat')).value)?.slice(0, 600)
);
await part('a saved key', async () => {
  const saved = await saveKey(session, 'sk-made-up-only-for-this-trial');
  const read = await readKey(session);
  return `${saved} ${read} ${await keyPlace(session)}`;
});
await part('no question of macOS', () => assertNoPrompt());
await part('chats on the page', () => {
  closeOffer();
  hands('menu', 'Go', 'Mira');
  shows('^How much rice|^Rice', 30);
});
await part('memory page', async () => {
  hands('press', '^Memory$');
  await sleep(4000);
});
await part('settings with entries', () => {
  hands('menu', 'Tuturuuu', 'Settings…');
  shows('^API Keys$', 30);
});
for (const name of ['Library', 'Projects', 'API Keys', 'Models'])
  await part(`entries ${name}`, async () => {
    hands('press', `^${name}$`);
    await sleep(4000);
  });
await part('leave settings again', () => hands('press', '^Close$'));

await part('open the task', async () => {
  closeOffer();
  hands('menu', 'Go', 'Tasks');
  shows('^New list$', 30);
  await sleep(1500);
  hands('click', '^Buy rice$');
  await sleep(2500);
});
await part('press the task', async () => {
  if (started.shows('^Add a subtask$', 1)) return 'open already';
  hands('press', '^Buy rice$');
  await sleep(2500);
});
await part('a subtask', async () => {
  hands('click', '^Add a subtask$');
  type('Look at the price');
  await sleep(500);
  key('36');
  await sleep(3000);
  shows('^Look at the price$', 5);
  return `copies ${copies()}`;
});
await part('a form', async () => {
  closeOffer();
  await started.openApp('Forms');
  shows('^New form$', 30);
  look('forms-empty');
  hands('press', '^New form$');
  await sleep(2000);
  hands('click', '^Form title$');
  type('Survey one');
  await sleep(4000);
  return `copies ${copies()}`;
});
await part('slides', async () => {
  closeOffer();
  await started.openApp('Slides');
  shows('^New slides$', 30);
  hands('wide', '1024');
  hands('press', '^New slides$');
  await sleep(2500);
  hands('scroll', '^Write your slides in Markdown');
  hands('click', '^Write your slides in Markdown');
  type('Rice and tea');
  await sleep(4000);
  must(started.hands('focus', '10', '^Rice and tea$'), 'the text has the keys');
});
await part('quit and start again', async () => {
  await started.quit();
  const isOver = await until(
    20,
    () => !run('ps', '-axww', '-o', 'args=').includes(TARGET.app)
  );
  started = await Started.open(TARGET);
  await started.home();
  return `nothing left: ${Boolean(isOver)}`;
});
await part('go back to a copy', async () => {
  closeOffer();
  hands('menu', 'File', 'Go back to a copy…');
  await sleep(3000);
  return copies();
});
await part('use the copy', async () => {
  hands('press', '^Use the copy last changed');
  await sleep(5000);
});
await part('tasks after the copy', async () => {
  hands('menu', 'Go', 'Tasks');
  shows('^New list$', 30);
  shows('^Buy rice$', 10);
});
await part('chat after the start', async () => {
  hands('menu', 'Go', 'Mira');
  shows('^How much rice|^Rice', 60);
});
await part('last quit', () => started.quit());
console.log(`Done, ${failures} missed`);
process.exit(failures ? 1 : 0);
