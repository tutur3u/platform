// Usage: electron test/switcher-window.mjs, after `bun run build`, on a computer
// with a screen. Opens a made-up page of the website twice with the real preload
// and looks at it from its first frame on: the switcher of the libraries must
// never show beside a sidebar that has one, and must stay where it has none.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, session } from 'electron';

const folder = mkdtempSync(join(tmpdir(), 'switcher-window-'));
app.setPath('userData', folder);
app.commandLine.appendSwitch('use-mock-keychain');
const say = (text) => process.stdout.write(`${text}\n`);
const stop = setTimeout(() => {
  say('RESULT RED too slow');
  app.exit(1);
}, 30_000);

const PAGE = `<!doctype html><title>Tasks</title><script>
  window.seen = { tops: [], shift: 0 };
  new PerformanceObserver((list) => {
    for (const { value } of list.getEntries()) seen.shift += value;
  }).observe({ type: 'layout-shift', buffered: true });
  const look = () => {
    const boards = document.querySelector('nav');
    if (boards) seen.tops.push(boards.getBoundingClientRect().top);
    requestAnimationFrame(look);
  };
  look();
</script><body style="margin:0"><aside><div data-sidebar-workspace-select style="height:49px">Library</div><nav>Boards</nav></aside>`;

async function look(beside) {
  const window = new BrowserWindow({
    webPreferences: {
      preload: fileURLToPath(
        new URL('../dist/preload/preload.cjs', import.meta.url)
      ),
      partition: `look-${beside}`,
      contextIsolation: true,
      sandbox: true,
    },
  });
  const { webContents } = window;
  session.fromPartition(`look-${beside}`).protocol.handle(
    'https',
    () =>
      new Response(PAGE, {
        headers: {
          'content-type': 'text/html',
          // The app's style must not need a permission of the page.
          'content-security-policy':
            "default-src 'none'; script-src 'unsafe-inline'; style-src-attr 'unsafe-inline'",
        },
      })
  );
  webContents.ipc.on('page:beside', (event) => {
    event.returnValue = beside;
  });
  await window.loadURL('https://tuturuuu.com/tasks/personal');
  await new Promise((resolve) => setTimeout(resolve, 1_000));
  const { tops, shift } = await webContents.executeJavaScript('window.seen');
  window.destroy();
  return { tops: [...new Set(tops)].join(), frames: tops.length, shift };
}

app.whenReady().then(async () => {
  let failed = false;
  try {
    for (const [beside, top] of [
      ['apps library', '0'],
      ['apps', '49'],
    ]) {
      const { tops, frames, shift } = await look(beside);
      const isRight = tops === top && shift === 0 && frames > 5;
      failed ||= !isRight;
      say(
        `${isRight ? 'ok   ' : 'RED  '} "${beside}": the boards begin at ${tops}, in ${frames} frames, layout shift ${shift}`
      );
    }
  } catch (error) {
    failed = true;
    say(`FAIL ${error?.stack ?? error}`);
  }
  clearTimeout(stop);
  say(failed ? 'RESULT RED' : 'RESULT GREEN');
  rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  app.exit(failed ? 1 : 0);
});
app.on('window-all-closed', () => {});
