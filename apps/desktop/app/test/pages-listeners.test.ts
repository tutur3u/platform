import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const START = "import { contextBridge, ipcRenderer } from 'electron';";
const text = readFileSync(
  new URL('../src/preload/pages.cts', import.meta.url),
  'utf8'
);
assert.ok(text.startsWith(START));
const CODE = stripTypeScriptTypes(text.slice(START.length));

type Add = (run: (value?: unknown) => void) => () => void;
type Page = {
  onChange: Add;
  onClear: Add;
  onGo: Add;
  side: { onEvent: Add; onAsk: Add };
  microphone: { onEnd: Add };
};

/** The preload of the app's own pages, with what it says to its console. */
function openPage() {
  const channels = new Map<string, (event: null, value?: unknown) => void>();
  const page: { current?: Page } = {};
  const said: string[] = [];
  runInNewContext(CODE, {
    process: { isMainFrame: true },
    console: { error: (...words: unknown[]) => said.push(words.join(' ')) },
    addEventListener: () => {},
    ipcRenderer: {
      on: (channel: string, run: (event: null, value?: unknown) => void) =>
        channels.set(channel, run),
      send: () => {},
      invoke: () => {},
    },
    contextBridge: {
      executeInMainWorld: () => {},
      exposeInMainWorld: (name: string, value: Page) => {
        if (name === 'tuturuuu') page.current = value;
      },
    },
  });
  assert.ok(page.current);
  const send = (channel: string, value?: unknown) => {
    const run = channels.get(channel);
    assert.ok(run, channel);
    run(null, value);
  };
  return { page: page.current, said, send };
}

const MESSAGES: [string, (page: Page) => Add, unknown, unknown][] = [
  ['pages:clear', (page) => page.onClear, 'account', 'account'],
  ['pages:clear', (page) => page.onClear, undefined, undefined],
  ['pages:change', (page) => page.onChange, undefined, undefined],
  ['pages:go', (page) => page.onGo, '/notes', '/notes'],
  ['pages:side', (page) => page.side.onEvent, 'open', 'open'],
  ['pages:side', (page) => page.side.onAsk, null, undefined],
  ['pages:quiet', (page) => page.microphone.onEnd, undefined, undefined],
];

for (const [channel, listen, value, heard] of MESSAGES)
  test(`${channel} (${value}) reaches every part of the page, also after one that throws`, () => {
    const { page, said, send } = openPage();
    const add = listen(page);
    const got: [string, unknown][] = [];
    add((one) => got.push(['before', one]));
    const leave = add(() => {
      throw new Error('a private title');
    });
    add((one) => got.push(['after', one]));
    send(channel, value);
    assert.deepEqual(got, [
      ['before', heard],
      ['after', heard],
    ]);
    // The console is told that it happened, and nothing of what was there.
    assert.equal(said.length, 1);
    assert.doesNotMatch(said.join(), /private/);
    leave();
    send(channel, value);
    assert.equal(got.length, 4);
    assert.equal(said.length, 1);
  });
