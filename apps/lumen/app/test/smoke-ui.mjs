// Drives a headless Chrome over the DevTools protocol and reads what is on screen.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
const { REPO, OUT, SCRATCH, UI_LANG, CHROME, BASE, TOKEN_FILE, DATASET } = process.env;
const messages = (await import(`${REPO}/src/ui/i18n/${UI_LANG}.ts`))[UI_LANG];
// The app's own way to put a count into a text, where this copy of Lumen has it.
const fillFile = `${REPO}/src/ui/i18n/fill.ts`;
const fillText = existsSync(fillFile) ? (await import(fillFile)).fillText
  : (text, values) => text.replace(/\{(\w+)\}/g, (_, name) => String(values[name] ?? ''));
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
/** What the page's policy refused, as the page itself was told. */
const refusals = [];
let failed = 0;
let unavailableReason = '';
try {
  const unavailableMs = Number(process.env.SMOKE_UI_WAIT_MS) || 15000;
  const commandMs = Number(process.env.SMOKE_UI_COMMAND_MS) || unavailableMs;
  const unavailable = (what) => Object.assign(new Error(what), { unavailable: true });
  const socketMs = Number(process.env.SMOKE_UI_SOCKET_MS) || unavailableMs;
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
    socketMs);
  let next = 0;
  let askedToLeave = false;
  const pending = new Map();
  socket.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    const answer = pending.get(m.id);
    if (typeof answer === 'function') answer(m);
    // The page asks before unsaved text is lost, and answers nothing else until that is decided.
    if (m.method === 'Page.javascriptDialogOpening' && m.params.type === 'beforeunload') {
      askedToLeave = true;
      send('Page.handleJavaScriptDialog', { accept: true }).catch(() => undefined);
    }
    if (m.method === 'Runtime.exceptionThrown') problems.push(`exception: ${m.params.exceptionDetails.text}`);
    if (m.method === 'Runtime.bindingCalled' && m.params.name === 'lumenRefused') refusals.push(JSON.parse(m.params.payload));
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
  const datasets = `[role="dialog"][data-state="open"][aria-label=${q(messages['ex.choose'])}]`;
  const overlay = [dialog, sheet, datasets].join(', ');
  const screen = () => run(`(() => {
    const root = document.querySelector(${q(overlay)}) ?? document.body;
    const attrs = [...root.querySelectorAll('[placeholder],[aria-label]')]
      .flatMap((e) => [e.getAttribute('placeholder'), e.getAttribute('aria-label')]).filter(Boolean);
    const toasts = document.querySelector('[data-sonner-toaster]')?.innerText ?? '';
    return [root.innerText, ...attrs, toasts].join(String.fromCharCode(10)); })()`);
  const sees = (text) => until(`text ${q(text)}`, async () => (await screen()).includes(text), 5_000);
  const check = async (label, keys) => {
    for (const key of keys) {
      const text = fillText(messages[key], { n: 5 }, UI_LANG);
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
  // A look that depends on a style the page's policy refuses is lost without a word, so it is asked for here.
  const looks = async (label, selector, property, value) => {
    const got = await run(`(() => { const e = document.querySelector(${q(selector)}); return e && getComputedStyle(e)[${q(property)}]; })()`);
    if (got !== value) { failed++; console.log(`  assert failed: ${label}: ${property} of ${selector} is ${q(got)}, not ${q(value)}`); }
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
  // Every dataset is in one list, behind the arrow beside Explorer's first tab.
  const openDatasets = async () => {
    // Going to Explorer again from one of its pages could close the list just after it opens.
    const there = await run(`[...document.querySelectorAll('main button')].some((e) => e.getAttribute('aria-label') === ${q(messages['ex.choose'])})`);
    if (!there) await find('.sidebar a', messages['nav.explorer']);
    await find('main button', messages['ex.choose']);
  };
  const go = async (label) => { await openDatasets(); await find(`${datasets} a`, label); };
  const settingsTab = (tab) => find(`${dialog} .settings-shell-item`, messages[`settings.tab.${tab}`]);
  const close = () => find(`${dialog} [data-slot="dialog-close"]`);

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Log.enable');
  // Chrome does not log everything the policy refuses, such as code made from text, but it tells the page.
  await send('Runtime.addBinding', { name: 'lumenRefused' });
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `document.addEventListener('securitypolicyviolation', (e) => lumenRefused(JSON.stringify({
      rule: e.violatedDirective, what: e.blockedURI, file: e.sourceFile, line: e.lineNumber, column: e.columnNumber })));`,
  });
  // Lumen keeps the language with its data, and that choice wins over the one in the browser. This
  // is what choosing it in Settings saves; <html lang> below shows whether the page uses it.
  await fetch(`${BASE}/api/preferences`, {
    method: 'PATCH', headers: { 'content-type': 'application/json', 'x-lumen-token': token },
    body: JSON.stringify({ 'lumen.language': UI_LANG }), signal: AbortSignal.timeout(unavailableMs),
  });
  await send('Page.navigate', { url: `${BASE}/#token=${token}` });
  await until('sidebar', () => run(`Boolean(document.querySelector('.sidebar'))`));
  if ((await run('location.hash')).includes('token=')) { failed++; console.log('  assert failed: token left in address bar'); }
  const lang = await run('document.documentElement.lang');
  if (lang !== UI_LANG) { failed++; console.log(`  assert failed: <html lang> is ${lang}`); }
  await check('home', ['nav.home', 'nav.explorer', 'nav.settings', 'bubble.placeholder']);
  await openDatasets();
  await check('datasets', ['nav.newDataset', 'collection.notes', 'collection.tasks', 'collection.contacts']);
  await find(`${datasets} a`, messages['collection.notes']);
  await check('notes', ['generate.button', 'records.add', 'records.search', 'field.title', 'field.body', 'field.tags']);
  await choose('main header button', messages['records.more.actions']);
  await check('export-menu', ['records.exportCsv', 'records.exportJson']);
  await press('Escape');

  await go(messages['collection.tasks']);
  await check('tasks', ['field.priority', 'field.due_date', 'tasks.all']);

  await find('main header button', messages['generate.button']);
  await looks('generate', 'body', 'overflowY', 'hidden');
  await find(`${dialog} button`, messages['generate.sample']);
  await check('generate', ['generate.title', 'generate.model', 'generate.sample', 'generate.instruction',
    'generate.instructionPlaceholder', 'generate.count', 'generate.review']);
  await fill(`${dialog} textarea`, '   ');
  await submit(dialog);
  // A blank instruction is not refused here: the dialog sends its first suggestion instead.
  await check('generate-blank', ['generate.reviewCount', 'generate.again']);
  await find(`${dialog} button`, messages['generate.again']);
  await fill(`${dialog} textarea`, 'five tasks');
  await submit(dialog);
  await check('generate-preview', ['generate.reviewCount', 'generate.add']);
  await find(`${dialog} button`, fillText(messages['generate.add'], { n: 5 }, UI_LANG));
  await check('generate-done', ['generate.done']);
  await looks('generate-done', '[data-sonner-toaster]', 'position', 'fixed');

  // A note with a flowchart. Mermaid measures its words on the page, so its styles have to count there. With a link in it, it is still a picture.
  const api = (path, init) => fetch(`${BASE}${path}`, {
    ...init, headers: { 'content-type': 'application/json', 'x-lumen-token': token }, signal: AbortSignal.timeout(unavailableMs),
  });
  const body = '```mermaid\ngraph TD\n  A[Order the paint] -->|when dry| B[Paint]\n  click B "https://example.com"\n  classDef hot fill:#f96,font-size:20px\n  class A hot\n```';
  const made = await api('/api/collections/default-notes/records', { method: 'POST', body: JSON.stringify({ data: { title: 'Flowchart', body } }) });
  const { id: note } = await made.json();
  await run(`location.hash = '#/c/default-notes?record=${note}'`);
  await until('the flowchart', () => run(`(document.querySelector('figure img')?.naturalWidth ?? 0) > 0`));
  await check('flowchart', ['markdown.diagramSource']);
  await run(`location.hash = '#/c/default-notes'`);
  await until('the note to close', () => run(`!document.querySelector('figure img')`));
  await api(`/api/records/${note}`, { method: 'DELETE' });

  await go(DATASET);
  await find('main header button', messages['records.add']);
  await check('record-sheet', ['records.add', 'app.save', 'app.close']);
  await fill(`${sheet} input[required]`, 'x');
  await fill(`${sheet} input[inputmode="decimal"]`, 'abc');
  await submit(sheet);
  await check('record-bad-number', ['error.invalid_record']);
  await find(`${sheet} button`, messages['app.close']);

  await openDatasets();
  await find(`${datasets} button`, messages['nav.newDataset']);
  await check('new-dataset', ['dataset.title', 'dataset.name', 'dataset.fields', 'dataset.addField', 'dataset.create']);
  await choose(`${dialog} [role="combobox"]`);
  await until('list of choices', () => run(`Boolean(document.querySelector('[data-radix-select-viewport]'))`));
  await looks('new-dataset', '[data-radix-select-viewport]', 'scrollbarWidth', 'none');
  await press('Escape');
  await until('list of choices to close', () => run(`!document.querySelector('[data-radix-select-viewport]')`));
  await close();

  await find('.sidebar button', messages['nav.settings']);
  await check('settings', ['settings.title', 'settings.language']);
  await settingsTab('appearance');
  await check('settings-appearance', ['settings.appearance', 'settings.theme', 'theme.system']);
  await settingsTab('data');
  await find(`${dialog} #data summary`);
  await check('settings-data', ['settings.data', 'settings.dataDir']);
  await settingsTab('guide');
  await check('settings-guide', ['guide.tour', 'settings.shortcuts']);
  await settingsTab('about');
  await check('settings-about', ['settings.version', 'settings.updates']);

  // Simulate a tab reopening with a cached token from a stopped instance.
  await run(`(() => {
    localStorage.setItem('lumen.token', 'stale');
    setTimeout(() => location.reload(), 0);
    return true;
  })()`);
  await check('stale-token', ['error.unauthorized', 'app.retry']);
  // The new record above was typed and closed, never saved.
  if (!askedToLeave) { failed++; console.log('  assert failed: the page did not ask before unsaved text was lost'); }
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
// The page's policy refuses styles and scripts that are not Lumen's own files. The page still works then,
// but not as it was made: see src/server/bundled-styles.ts for a library that asks for what is refused.
const refused = new Map();
for (const refusal of refusals) refused.set(JSON.stringify(refusal), (refused.get(JSON.stringify(refusal)) ?? 0) + 1);
for (const [refusal, times] of refused) {
  const { rule, what, file, line, column } = JSON.parse(refusal);
  failed++;
  console.log(`  assert failed: the page's policy refused ${what} (${rule}) ${times} times, from ${file || 'the page'}:${line}:${column}`);
}
if (unavailableReason && !failed) notChecked(unavailableReason);
process.exit(failed ? 1 : 0);
