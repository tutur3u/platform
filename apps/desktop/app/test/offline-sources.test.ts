import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

/** Every way to another computer, or to a program that could go there. */
const WAYS = {
  fetch: /\bfetch\s*\(|\b(?:net|globalThis)\.fetch\b(?!\s*\()/g,
  module:
    /['"](?:(?:node:)?(?:https?|http2|net|tls|dgram|dns|dns\/promises|child_process|worker_threads|cluster)|undici|ws|axios|got|node-fetch)['"]/g,
  page: /\b(?:WebSocket|EventSource|XMLHttpRequest|sendBeacon|WebTransport|RTCPeerConnection)\b/g,
  electron:
    /\bnet\.request\b|\.(?:webRequest|preconnect|downloadURL|resolveHost)\b|\b(?:autoUpdater|utilityProcess|openExternal)\b/g,
};
type Way = keyof typeof WAYS;

const ENGINE = 'asks the engine on 127.0.0.1, never another host';
const TOOL = 'starts a tool of macOS that works on this Mac only';
const SSH = 'asks github.com by ssh, but not in Offline mode: see start.ts';
const REMOVED = 'takes it away from pages, or guards it';
/**
 * Who may go around `offline/gate.ts`, how often it stands in the file, and
 * why. Whoever adds a line here says why Offline mode still holds.
 */
const KNOWN: Record<string, Partial<Record<Way, [number, string]>>> = {
  'main/offline/gate.ts': {
    fetch: [2, 'the gate itself'],
    electron: [1, 'the gate itself'],
  },
  'main/worlds/booths.ts': { fetch: [1, 'gets gateFetch from main.ts'] },
  'main/engine/calls.ts': { fetch: [1, ENGINE] },
  'main/engine/held.ts': { fetch: [1, ENGINE] },
  'main/lumen/engine.ts': {
    fetch: [1, ENGINE],
    // The gate does NOT reach into that process, so it doesn't run then.
    module: [2, 'looks for a free port, and asks ps and lsof'],
  },
  'main/engine/verified-launch.ts': {
    module: [1, 'starts the engine, but not in Offline mode'],
  },
  'main/local-network.ts': {
    module: [1, 'compares addresses only'],
    electron: [1, 'looks up a name after the gate has let it pass'],
  },
  'main/updates/channels.ts': {
    fetch: [3, 'its own fetch is gateFetch'],
    module: [1, 'checks and unpacks an app with tools of macOS'],
  },
  'main/updates/start.ts': {
    electron: [2, 'the updater of macOS: updater.ts asks it nothing then'],
  },
  'main/val/transport.ts': {
    module: [2, 'looks at the gate itself, and ends with it'],
  },
  'main/computer.ts': { electron: [1, 'the system browser, not the app'] },
  'main/outside.ts': { electron: [1, 'the system browser, not the app'] },
  'main/offer-download.ts': {
    electron: [1, 'the system browser, not the app'],
  },
  'main/private-update/github.ts': {
    fetch: [1, 'a word of Ruby, no request'],
    module: [1, SSH],
  },
  'main/private-update/helper.ts': {
    fetch: [4, 'a word of Ruby, no request'],
    module: [1, SSH],
  },
  'main/private-update/device.ts': { module: [2, TOOL] },
  'main/private-update/receive.ts': { module: [1, TOOL] },
  'main/private-update/recover.ts': { module: [1, TOOL] },
  'main/private-update/stage.ts': { module: [1, TOOL] },
  'main/key-window/default-keychain.ts': { module: [1, TOOL] },
  'main/labs/computer-use.ts': { module: [1, TOOL] },
  'main/out-of-backups.ts': { module: [1, TOOL] },
  'main/plain-start.ts': { module: [1, TOOL] },
  'main/put-file.ts': { module: [1, TOOL] },
  'main/screen-share/elsewhere.ts': { module: [1, TOOL] },
  'main/this-mac/gate.ts': { module: [1, TOOL] },
  'main/update-core/armed.ts': { module: [1, 'a type and nothing else'] },
  'main/update-core/assess.ts': { module: [1, TOOL] },
  'main/update-core/change.ts': { module: [1, TOOL] },
  'main/update-core/journal.ts': { module: [1, TOOL] },
  'main/unpacked-update.ts': { module: [1, TOOL] },
  'main/vision/heic.ts': { module: [1, TOOL] },
  'preload/pages.cts': { page: [2, REMOVED] },
  'preload/this-mac.cts': { page: [1, REMOVED] },
  'preload/webrtc-guard.cts': { page: [4, REMOVED] },
};

const SRC = new URL('../src/', import.meta.url);
const sources = () =>
  readdirSync(SRC, { recursive: true, encoding: 'utf8' })
    .filter((name) => /\.c?ts$/.test(name))
    .map((name) => ({ name, text: readFileSync(new URL(name, SRC), 'utf8') }));

/** What a source has of these ways, without its comments. */
function waysIn(source: string): Partial<Record<Way, number>> {
  // A path such as '/api/records/*' is no comment, so it needs a space before.
  const text = source.replace(/^\s*\/\/.*$|(?<=^|\s)\/\*[^]*?\*\//gm, '');
  const found: Partial<Record<Way, number>> = {};
  for (const way of Object.keys(WAYS) as Way[]) {
    const { length } = text.match(WAYS[way]) ?? [];
    if (length) found[way] = length;
  }
  return found;
}

test('nothing new leaves the app without the gate', () => {
  const files = sources();
  assert.ok(files.length > 300, `${files.length}`);
  for (const { name, text } of files) {
    const known: Partial<Record<Way, number>> = {};
    for (const way of Object.keys(WAYS) as Way[]) {
      const count = KNOWN[name]?.[way]?.[0];
      if (count) known[way] = count;
    }
    assert.deepEqual(
      waysIn(text),
      known,
      `${name}: use gateFetch or filterRequests of offline/gate.ts`
    );
  }
  const names = new Set(files.map(({ name }) => name));
  for (const name of Object.keys(KNOWN)) assert.ok(names.has(name), name);
});

test('the look finds each way when somebody adds it', () => {
  for (const [way, texts] of Object.entries({
    fetch: [
      "await fetch('https://a.example/')",
      'web.fetch(address, {})',
      'net.fetch(address)',
      'const ask = net.fetch;',
    ],
    module: [
      "import https from 'node:https';",
      "import { connect } from 'tls';",
      "await import('node:net')",
      "import { request } from 'undici';",
    ],
    page: ['new WebSocket(address)', 'navigator.sendBeacon(address)'],
    electron: [
      'net.request(address)',
      'web.webRequest.onBeforeRequest(null)',
      'web.preconnect({ url })',
      'shell.openExternal(url)',
    ],
  }))
    for (const text of texts)
      assert.deepEqual(waysIn(text), { [way]: 1 }, text);
  assert.deepEqual(waysIn('gateFetch(web, address)'), {});
  assert.deepEqual(waysIn('// fetch(address)\n/* new WebSocket() */'), {});
  assert.deepEqual(waysIn("at('/a/*'); fetch(b); at('/a/*/c')"), { fetch: 1 });
});

test('the gate is there before the app makes a session', () => {
  const main = readFileSync(new URL('main/main.ts', SRC), 'utf8');
  const at = main.indexOf('\nguardSessions(app);\n');
  assert.ok(at > 0 && at < main.search(/\bapp\s*\.whenReady\(\)/));
});
