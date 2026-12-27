// Usage: electron test/look-restart-window.mjs, after `bun run build`, on a
// computer with a screen. It really quits and opens the app's look again, each
// time in a new process, on a folder that is made up and thrown away. It looks
// at which icon the Dock is given at the start and what the look file holds.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { app } from 'electron';

const SAID = 'LOOK ';
const [folder, wishes] = [process.env.LOOK_FOLDER, process.env.LOOK_WISHES];

/** One start of the app: what it shows first, then what a person chooses. */
async function oneStart() {
  app.setPath('userData', folder);
  await app.whenReady();
  const dock = [];
  const setIcon = app.dock.setIcon.bind(app.dock);
  app.dock.setIcon = (path) => {
    setIcon(path);
    dock.push(path.split('/').slice(-2).join('/'));
  };
  const { startLook } = await import('../dist/main/theme/start.js');
  const look = startLook(() => null);
  const state = await look.call('state', {});
  const first = [...dock];
  for (const [name, value] of JSON.parse(wishes)) await look.call(name, value);
  console.log(SAID + JSON.stringify({ first, state, last: dock.at(-1) }));
  app.quit();
}

function start(at, ...chosen) {
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [import.meta.filename],
    {
      env: {
        ...process.env,
        LOOK_FOLDER: at,
        LOOK_WISHES: JSON.stringify(chosen),
      },
      encoding: 'utf8',
      timeout: 20_000,
    }
  );
  const line = stdout.split('\n').find((text) => text.startsWith(SAID));
  assert.ok(status === 0 && line, `The app did not start: ${stderr}`);
  return JSON.parse(line.slice(SAID.length));
}

async function all() {
  const root = mkdtempSync(join(tmpdir(), 'look-restart-'));
  try {
    const first = start(
      root,
      ['mode', { mode: 'dark' }],
      ['theme', { theme: 'matcha' }]
    );
    const { badge } = first.state;
    console.log(`the badge can be hidden: ${badge !== null}`);
    const { PRODUCT_NAME } = await import('../dist/main/config.js');
    const canary = PRODUCT_NAME.endsWith('(Canary)');
    const usual = canary ? 'neon' : 'night-sky';
    if (canary) assert.deepEqual(first.first, ['plain/neon.png']);
    else assert.match(first.first.join(), /^[a-z]+\/night-sky\.png$/);
    console.log('ok    the usual icon is set at the first start');

    const hide = badge === null ? [] : [['badge', { badge: false }]];
    const second = start(root, ['icon', { icon: 'tet' }], ...hide);
    assert.deepEqual(second.first, first.first);
    assert.deepEqual(
      [second.state.mode, second.state.theme, second.state.icon],
      ['dark', 'matcha', usual]
    );
    console.log('ok    the theme and the usual icon are there again');

    const third = start(root);
    assert.deepEqual(third.first, [second.last]);
    assert.match(second.last, badge === null ? /\/tet\.png$/ : /^plain\/tet/);
    assert.deepEqual(third.state, {
      ...second.state,
      icon: 'tet',
      badge: badge === null ? null : false,
    });
    console.log('ok    another icon and the badge switch are there again');
    console.log('RESULT GREEN');
    return 0;
  } catch (error) {
    console.log(`RESULT RED ${error.message}`);
    return 1;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

if (folder) void oneStart();
else void app.whenReady().then(async () => app.exit(await all()));
