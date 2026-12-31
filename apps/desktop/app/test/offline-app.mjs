// One start of the whole app for offline-count.mjs, which counts from outside.
// Usage: electron test/offline-app.mjs sign-in|first|second, with FOLDER and
// PORT in the environment. The person and the website are made up.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { app, BaseWindow, dialog, Menu, session, webContents } from 'electron';
import * as gate from '../dist/main/offline/gate.js';

const step = process.argv.at(-1);
const { FOLDER, PORT } = process.env;
assert.ok(FOLDER && PORT, 'offline-count.mjs starts this');
app.setPath('userData', FOLDER);
app.commandLine.appendSwitch('user-data-dir', FOLDER);
// Nothing here needs the keychain of the person. This makes sure of it.
app.commandLine.appendSwitch('use-mock-keychain');
// Every name leads to the made-up website on this Mac.
app.commandLine.appendSwitch('host-resolver-rules', `MAP * 127.0.0.1:${PORT}`);
app.commandLine.appendSwitch('ignore-certificate-errors');
app.commandLine.appendSwitch('no-proxy-server');

/**
 * Each question gets its first answer at once, which is to stay offline. Only
 * the one about the download gets a yes, because the mode comes on with it.
 */
let questions = 0;
dialog.showMessageBox = async (_window, { message = '' } = {}) => {
  questions += 1;
  const isDownload = /download|tải xuống/i.test(message);
  return { response: isDownload ? 1 : 0, checkboxChecked: false };
};
/**
 * A page that is late is left, so that no real box holds up the app. Any other
 * question of this kind gets its first answer, too.
 */
dialog.showMessageBoxSync = (_window, { message = '' } = {}) => {
  questions += 1;
  const isUnsaved = /^(?:Leave without saving|Rời đi mà không lưu)\?$/;
  return isUnsaved.test(message) ? 1 : 0;
};
/** Where the made-up download goes: into the folder that is thrown away. */
dialog.showSaveDialog = async () => ({
  ...{ canceled: false, filePath: join(FOLDER, 'made-up.bin') },
});

const WEBSITE = 'https://tuturuuu.com/';
const tell = (what, more = {}) => process.send({ what, ...more });
/** The count outside goes on until it has noted the end of this part. */
const part = (name) =>
  new Promise((resolve) => {
    process.once('message', resolve);
    tell('part', { name });
  });
const part64 = (value) =>
  Buffer.from(JSON.stringify(value)).toString('base64url');
const cookies = () => session.fromPartition('persist:tuturuuu-desktop').cookies;
const signIn = async () =>
  (await cookies().get({ url: WEBSITE, name: 'sb-test-auth-token' }))[0]?.value;
const isBar = (page) => page.session === session.fromPartition('app-bar');

async function until(what, is) {
  const end = Date.now() + 20_000;
  while (!is()) {
    assert.ok(Date.now() < end, what);
    await sleep(50);
  }
}
const mode = () => {
  const all = Menu.getApplicationMenu()?.items ?? [];
  return all
    .flatMap(({ submenu }) => submenu?.items ?? [])
    .find(({ label }) => /^(?:Offline mode|Chế độ ngoại tuyến)$/.test(label));
};
async function turn(isOn) {
  assert.ok(mode()?.enabled, 'the entry in the menu');
  mode().click();
  await until(`the mode is ${isOn}`, () => gate.isOn() === isOn);
  await until('the menu says so', () => mode()?.checked === isOn);
}

/** Each app in the sidebar, one after the other. */
async function useAll() {
  const bar = webContents.getAllWebContents().find(isBar);
  assert.ok(bar, 'the sidebar');
  const names = await bar.executeJavaScript(
    `[...new Set([...document.querySelectorAll('button[data-app]')].map((one) => one.dataset.app))]`
  );
  for (const name of names) {
    await bar.executeJavaScript(
      `[...document.querySelectorAll('button[data-app="${name}"]')].at(0)?.click()`
    );
    await sleep(700);
  }
  return names;
}
/**
 * What is under way at the moment of the switch: a page that is loading and a
 * file that is being downloaded. The made-up website never comes to their end.
 */
async function begin() {
  const web = session.fromPartition('persist:tuturuuu-desktop');
  const page = webContents
    .getAllWebContents()
    .find((one) => one.session === web);
  assert.ok(page, 'a page of the website');
  let item = null;
  let ended = '';
  web.once('will-download', (_event, one) => {
    item = one;
    one.once('done', (_done, state) => {
      ended = state;
    });
  });
  page.downloadURL(`${WEBSITE}never-ends/file`);
  await until('a download', () => (item?.getReceivedBytes() ?? 0) > 0);
  page.loadURL(`${WEBSITE}never-ends/page`).catch(() => {});
  await sleep(500);
  return () => ended;
}
/** The ways of the main process and of a page, asked on purpose. */
async function ask() {
  const [page] = webContents.getAllWebContents();
  const web = session.fromPartition('persist:tuturuuu-desktop');
  await Promise.allSettled([
    web.fetch(`${WEBSITE}asked`),
    page?.executeJavaScript(`fetch('${WEBSITE}asked').catch(() => 0); 0`),
  ]);
}
/** A program of its own, which no gate reaches. The address is nobody's. */
const outside = () =>
  new Promise((resolve) => {
    const perl =
      'use IO::Socket::INET; IO::Socket::INET->new(PeerAddr => "192.0.2.1:443", Timeout => 2)';
    execFile('/usr/bin/perl', ['-e', perl], () => resolve());
  });

async function first() {
  await until('a window', () => BaseWindow.getAllWindows().length > 0);
  await until('the menu', () => mode()?.enabled);
  await sleep(6_000);
  await outside();
  await sleep(2_000);
  await part('online');
  const before = await signIn();
  assert.ok(before, 'somebody is signed in');
  const download = await begin();
  await turn(true);
  await until('the download has ended', () => download() === 'cancelled');
  // What Chromium had open needs a moment to close.
  await sleep(1_000);
  await part('turning on');
  tell('used', { names: await useAll(), questions });
  await ask();
  await sleep(3_000);
  assert.equal(await signIn(), before, 'the sign-in is as before');
  await part('offline');
}

async function second() {
  assert.equal(gate.isOn(), true, 'it is on before the first window');
  await until('a window', () => BaseWindow.getAllWindows().length > 0);
  await until('the menu', () => mode()?.checked);
  await sleep(6_000);
  tell('used', { names: await useAll(), questions });
  await ask();
  assert.ok(await signIn(), 'still signed in');
  await sleep(2_000);
  await part('offline after a restart');
  const before = await signIn();
  await turn(false);
  await sleep(6_000);
  assert.equal(await signIn(), before, 'the same sign-in goes on');
  await part('online again');
}

const token = `${part64({})}.${part64({
  ...{ sub: 'anna', session_id: 's1', aal: 'aal1' },
  exp: Math.floor(Date.now() / 1000) + 7_200,
})}.x`;
async function setSignIn() {
  await cookies().set({
    ...{ url: WEBSITE, name: 'sb-test-auth-token', secure: true },
    value: encodeURIComponent(JSON.stringify({ access_token: token })),
    expirationDate: Math.floor(Date.now() / 1000) + 7_200,
  });
  await cookies().flushStore();
}

const steps = { 'sign-in': setSignIn, first, second };
const stop = setTimeout(() => app.exit(3), 150_000);
app.whenReady().then(async () => {
  let code = 0;
  try {
    await steps[step]();
  } catch (error) {
    code = 1;
    tell('red', { step, message: error.message });
  }
  clearTimeout(stop);
  await cookies().flushStore();
  app.exit(code);
});
if (step !== 'sign-in') void import(join('..', 'dist', 'main', 'main.js'));
