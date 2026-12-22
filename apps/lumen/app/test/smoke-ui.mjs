// Drives a headless Chrome over the DevTools protocol and reads what is on screen.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
const { REPO, OUT, SCRATCH, UI_LANG, CHROME, BASE, TOKEN_FILE, DATASET } = process.env;
const messages = (await import(`${REPO}/src/ui/i18n/${UI_LANG}.ts`))[UI_LANG];
const token = readFileSync(TOKEN_FILE, 'utf8').trim().split(': ')[1];
// The profile records the link with the token, so it lives in the private scratch folder.
const profile = mkdtempSync(`${SCRATCH}/chrome-`);
// Chrome missing, not startable or without a DevTools port is something this machine cannot do:
// the step is NOT CHECKED (exit 78), not failed.
const notChecked = (why) => {
  console.log(`  NOT CHECKED: ${why}`);
  writeFileSync(`${OUT}/tmp/notchecked-reason`, why);
  process.exit(78);
};
const chrome = (() => { try { return Bun.spawn([CHROME, '--headless=new', '--remote-debugging-port=0',
  `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
  '--disable-background-networking', '--disable-component-update', '--disable-sync',
  '--use-mock-keychain', '--password-store=basic', '--window-size=1200,900',
  '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', 'about:blank'],
  { stdout: 'ignore', stderr: 'ignore' }); } catch { return notChecked('Chrome could not be started'); } })();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, fn, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = await fn().catch((error) => { if (error.unavailable) throw error; return null; });
    if (value) return value;
    await wait(100);
  }
  throw new Error(`timed out waiting for ${what}`);
}
const problems = [];
let failed = 0;
let unavailableReason = '';
try {
  const unavailableMs = Number(process.env.SMOKE_UI_WAIT_MS) || 15000;
  const commandMs = Number(process.env.SMOKE_UI_COMMAND_MS) || unavailableMs;
  const unavailable = (what) => Object.assign(new Error(what), { unavailable: true });
  // A step that Chrome never completes (a port file that exists while nothing answers) is
  // bounded: it ends as "Chrome unavailable", never as a hang.
  const bounded = (what, work, ms) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(unavailable(what)), ms);
    work.then((value) => { clearTimeout(timer); resolve(value); }, (error) => { clearTimeout(timer); reject(error); });
  });
  const port = await until('DevTools port', async () =>
    existsSync(`${profile}/DevToolsActivePort`) && readFileSync(`${profile}/DevToolsActivePort`, 'utf8').split('\n')[0],
    unavailableMs).catch(() => { throw unavailable('the Chrome DevTools port did not open'); });
  const target = await until('page target', async () =>
    (await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(unavailableMs) })).json())
      .find((t) => t.type === 'page'),
    unavailableMs).catch(() => { throw unavailable('Chrome opened no page to check'); });
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await bounded('the Chrome DevTools socket did not open',
    new Promise((r, j) => { socket.onopen = r; socket.onerror = () => j(unavailable('the Chrome DevTools socket did not open')); }),
    unavailableMs);
  let next = 0;
  const pending = new Map();
  socket.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    const answer = pending.get(m.id);
    if (typeof answer === 'function') answer(m);
    if (m.method === 'Runtime.exceptionThrown') problems.push(`exception: ${m.params.exceptionDetails.text}`);
    if (m.method === 'Log.entryAdded' && m.params.entry.level !== 'verbose')
      problems.push(`${m.params.entry.level}: ${m.params.entry.text} ${m.params.entry.url ?? ''}`);
  };
  const send = (method, params = {}) => bounded(`Chrome did not answer the DevTools command ${method}`,
    new Promise((resolve, reject) => {
      const id = ++next;
      pending.set(id, (m) => (m.error ? reject(new Error(m.error.message)) : resolve(m.result)));
      socket.send(JSON.stringify({ id, method, params }));
    }), commandMs);
  const run = async (expression) =>
    (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.value;
  const q = JSON.stringify;
  const dialog = '[data-slot="dialog-content"][data-state="open"]';
  const sheet = '[data-slot="sheet-content"][data-state="open"]';
  const overlay = dialog + ', ' + sheet;
  const screen = () => run(`(() => {
    const root = document.querySelector(${q(overlay)}) ?? document.body;
    const attrs = [...root.querySelectorAll('[placeholder],[aria-label]')]
      .flatMap((e) => [e.getAttribute('placeholder'), e.getAttribute('aria-label')]).filter(Boolean);
    const toasts = document.querySelector('[data-sonner-toaster]')?.innerText ?? '';
    return [root.innerText, ...attrs, toasts].join(String.fromCharCode(10)); })()`);
  const sees = (text) => until(`text ${q(text)}`, async () => (await screen()).includes(text), 5_000);
  const check = async (label, keys) => {
    for (const key of keys) {
      const text = messages[key].replace('{n}', '5');
      try { await sees(text); } catch (error) {
        if (error.unavailable) throw error;
        failed++; console.log(`  assert failed: ${label}: ${key} = ${q(text)} not on screen`);
      }
    }
    writeFileSync(`${OUT}/screen-${UI_LANG}-${label}.txt`, await screen());
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(`${OUT}/shots/${UI_LANG}-${label}.png`, Buffer.from(shot.data, 'base64'));
    console.log(`  ${label}: checked ${keys.length} strings`);
  };
  const find = (selector, text, action = 'click') => until(`${selector} ${text ?? ''}`, () => run(`(() => {
    const value = ${q(text ?? null)};
    const hit = [...document.querySelectorAll(${q(selector)})].find((e) =>
      value === null || e.getAttribute('aria-label') === value || e.textContent.trim() === value
      || [...e.querySelectorAll('span')].some((part) => part.textContent.trim() === value));
    if (!hit || hit.disabled) return false;
    hit[${q(action)}]();
    return true; })()`));
  const press = async (key) => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key });
  };
  const choose = async (selector, label) => {
    await find(selector, label, 'focus');
    await press('Enter');
  };
  const fill = (selector, value) => until(`input ${selector}`, () => run(`(() => {
    const field = document.querySelector(${q(selector)});
    if (!field) return false;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set.call(field, ${q(value)});
    field.dispatchEvent(new Event('input', { bubbles: true }));
    return true; })()`));
  const submit = (scope) => find(`${scope} button[type="submit"]`);
  const go = (label) => find('.sidebar a', label);
  const close = () => find(`${dialog} [data-slot="dialog-close"]`);

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Log.enable');
  // The language is a browser setting: localStorage, else navigator.language.
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `if (location.hostname === '127.0.0.1') localStorage.setItem('lumen.language', ${q(UI_LANG)});`,
  });
  await send('Page.navigate', { url: `${BASE}/#token=${token}` });
  await until('sidebar', () => run(`Boolean(document.querySelector('.sidebar'))`));
  if ((await run('location.hash')).includes('token=')) { failed++; console.log('  assert failed: token left in address bar'); }
  const lang = await run('document.documentElement.lang');
  if (lang !== UI_LANG) { failed++; console.log(`  assert failed: <html lang> is ${lang}`); }
  await check('home', ['nav.newDataset', 'nav.settings', 'collection.notes', 'collection.tasks',
    'collection.contacts', 'generate.button', 'records.add', 'records.search', 'field.title', 'field.body', 'field.tags']);
  await choose('main header button', messages['records.more.actions']);
  await check('export-menu', ['records.exportCsv', 'records.exportJson']);
  await press('Escape');

  await go(messages['collection.tasks']);
  await check('tasks', ['field.priority', 'field.due_date', 'tasks.all']);

  await find('main header button', messages['generate.button']);
  await choose(`${dialog} [role="combobox"]`);
  await find('[role="option"]', messages['generate.sample']);
  await check('generate', ['generate.title', 'generate.provider', 'generate.sample', 'generate.instruction',
    'generate.instructionPlaceholder', 'generate.count', 'generate.review']);
  await fill(`${dialog} textarea`, '   ');
  await submit(dialog);
  await check('generate-blank', ['error.invalid_instruction']);
  await fill(`${dialog} textarea`, 'five tasks');
  await submit(dialog);
  await check('generate-preview', ['generate.reviewCount', 'generate.add']);
  await find(`${dialog} button`, messages['generate.add'].replace('{n}', '5'));
  await check('generate-done', ['generate.done']);

  await go(DATASET);
  await find('main header button', messages['records.add']);
  await check('record-sheet', ['records.add', 'app.save', 'app.close']);
  await fill(`${sheet} input[required]`, 'x');
  await fill(`${sheet} input[inputmode="decimal"]`, 'abc');
  await submit(sheet);
  await check('record-bad-number', ['error.invalid_record']);
  await find(`${sheet} button`, messages['app.close']);

  await find('.sidebar button', messages['nav.newDataset']);
  await check('new-dataset', ['dataset.title', 'dataset.name', 'dataset.fields', 'dataset.addField', 'dataset.create']);
  await close();

  await go(messages['nav.settings']);
  await check('settings', ['settings.title', 'settings.appearance', 'settings.language',
    'settings.theme', 'theme.system', 'settings.data', 'settings.dataDir', 'settings.version']);

  // Simulate a tab reopening with a cached token from a stopped instance.
  await run(`(() => {
    localStorage.setItem('lumen.token', 'stale');
    setTimeout(() => location.reload(), 0);
    return true;
  })()`);
  await check('stale-token', ['error.unauthorized', 'app.retry']);
  socket.close();
} catch (error) {
  if (error.unavailable) unavailableReason = error.message;
  else {
    failed++;
    console.log(`  assert failed: ${error.message}`);
  }
} finally {
  // Chrome gets TERM and, after a grace period, KILL; neither wait can outlast its bound, so a
  // Chrome that ignores TERM cannot keep this step from ending.
  chrome.kill();
  let ended = await Promise.race([chrome.exited.then(() => true), wait(3000).then(() => false)]);
  if (!ended) {
    chrome.kill('SIGKILL');
    const killWaitMs = /^[0-9]+$/.test(process.env.SMOKE_UI_KILL_WAIT_MS ?? '') ? Number(process.env.SMOKE_UI_KILL_WAIT_MS) : 2000;
    ended = killWaitMs === 0
      ? chrome.exitCode !== null || chrome.signalCode != null
      : await Promise.race([chrome.exited.then(() => true), wait(killWaitMs).then(() => false)]);
  }
  if (ended) {
    await wait(300);
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } else {
    // A Chrome not seen to exit may still be writing its profile. The profile stays, with a record
    // naming it, and the run reports it as NOT CLEANED; the next run's sweep removes both once no
    // process carries that profile.
    writeFileSync(`${profile}.unconfirmed`, `${chrome.pid}\n${profile}\n`);
    writeFileSync(`${OUT}/tmp/notcleaned-reason`,
      `Chrome process ${chrome.pid} of the [${UI_LANG}] UI check was not seen to exit after SIGKILL; its profile ${profile} is kept`);
  }
}
for (const line of problems) console.log(`  browser console ${line.replace(/token=[\w-]+/g, 'token=<redacted>')}`);
if (unavailableReason && !failed) notChecked(unavailableReason);
process.exit(failed ? 1 : 0);
