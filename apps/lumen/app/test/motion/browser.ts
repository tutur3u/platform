// Lumen with invented data in a temporary folder, shown in a headless Chrome of its own without a network. For the checks beside this file.
import { openApp } from '../../src/app';
import { sessionLink } from '../../src/desktop/open';
import { START_SKIPPED } from '../../src/guide/start';
import { buildAssets } from '../../src/server/assets';
import { startServer } from '../../src/server/server';
import { newSessionToken } from '../../src/server/token';
import { memoryKeychain, temporaryHome } from '../helpers';

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const TITLES = ['Harbour library opening', 'Caterer for the library', 'Spring garden plan', 'Lantern workshop', 'Ferry timetable', 'Reading room chairs', 'Seed order', 'Pottery course', 'Tide table', 'Neighbour breakfast'];
const BODY = 'Lena Ortiz leads this. Kofi Mensah still waits for a head count before the opening in spring, and the harbour office needs the final plan two weeks earlier.';
/** A step that never comes ends the run. */
const LIMIT = 170_000;

export const wait = (ms: number) => Bun.sleep(ms);
let failed = 0;
export function check(name: string, fine: boolean, seen?: unknown) {
  if (!fine) failed++;
  console.log(`${fine ? 'ok  ' : 'FAIL'} ${name}${fine || seen === undefined ? '' : ` ${JSON.stringify(seen)}`}`);
}

export interface Look { width?: number; height?: number; language?: 'en' | 'vi'; dark?: boolean; records?: number; }
export type Browser = Awaited<ReturnType<typeof connect>>;

/** Opens Lumen, runs `steps`, closes everything it started and ends with 1 if a check failed. */
export async function withLumen(look: Look, steps: (browser: Browser) => Promise<void>) {
  const [home, profile] = [temporaryHome(), temporaryHome()];
  const app = openApp(home.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  app.store.setSetting(START_SKIPPED, 'true');
  app.store.createRecords('default-notes', Array.from({ length: look.records ?? 120 }, (_, i) => ({ title: `${TITLES[i % TITLES.length]} ${1 + Math.floor(i / TITLES.length)}`, body: BODY })), 'user');
  const token = newSessionToken();
  const server = startServer({ port: 0, token, routes: app.routes, assets: await buildAssets(), rootProjectId: app.rootProjectId, logger: app.logger });
  const chrome = Bun.spawn([CHROME, '--headless=new', '--no-first-run', '--disable-component-update', '--disable-background-networking', '--use-mock-keychain',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--remote-debugging-port=0', `--user-data-dir=${profile.home}`, 'about:blank'], { stderr: 'pipe', stdout: 'ignore' });
  const late = setTimeout(() => { console.log('FAIL a step took too long'); chrome.kill(); process.exit(1); }, LIMIT);
  try {
    await steps(await connect(chrome.stderr, sessionLink(server.port!, token), look));
  } catch (error) {
    check(String(error), false);
  } finally {
    clearTimeout(late);
    chrome.kill();
    await chrome.exited;
    server.stop(true);
    app.close();
    home.cleanup();
    profile.cleanup();
  }
  process.exit(failed ? 1 : 0);
}

async function connect(stderr: ReadableStream<Uint8Array>, link: string, look: Look) {
  let told = '';
  for await (const part of stderr) {
    told += new TextDecoder().decode(part);
    if (/ws:\/\/\S+\s/.test(told)) break;
  }
  const port = /ws:\/\/[^:]+:(\d+)/.exec(told)?.[1];
  if (!port) throw new Error('Chrome gave no port');
  const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json() as { type: string; webSocketDebuggerUrl: string }[];
  const socket = new WebSocket(pages.find(({ type }) => type === 'page')!.webSocketDebuggerUrl);
  await new Promise((ready, refused) => { socket.onopen = ready; socket.onerror = refused; });
  let last = 0;
  const waiting = new Map<number, (result: Record<string, any>) => void>();
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(String(data)) as { id?: number; method?: string; result?: Record<string, any>; params?: Record<string, any> };
    if (message.id) {
      const done = waiting.get(message.id);
      waiting.delete(message.id);
      if (typeof done === 'function') done(message.result ?? {});
    }
    else if (message.method === 'Runtime.exceptionThrown') check('no errors on the page', false, message.params?.exceptionDetails?.exception?.description?.slice(0, 300));
  };
  const send = (method: string, params: object = {}) => new Promise<Record<string, any>>((done) => { waiting.set(++last, done); socket.send(JSON.stringify({ id: last, method, params })); });
  const run = async <T>(expression: string): Promise<T> => {
    const answer = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (answer.exceptionDetails) throw new Error(`${answer.exceptionDetails.exception?.description?.slice(0, 200)} in ${expression.slice(0, 100)}`);
    return answer.result?.value as T;
  };
  const until = async (what: string) => {
    for (let i = 0; i < 200; i++) { if (await run<boolean>(`!!(${what})`)) return; await wait(50); }
    throw new Error(`never: ${what}`);
  };
  /** From the next load on, every page runs this before its own scripts. */
  const early = (source: string) => send('Page.addScriptToEvaluateOnNewDocument', { source });
  const toggleSidebar = async () => { for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'b', code: 'KeyB', windowsVirtualKeyCode: 66, modifiers: 4 }); };
  /** Presses the first one on screen, as a person would. */
  const press = async (selector: string) => {
    const spot = await run<[number, number] | null>(`(()=>{const e=[...document.querySelectorAll(${JSON.stringify(selector)})].find(e=>e.checkVisibility({visibilityProperty:true})&&!e.closest('[inert]'));if(!e)return null;const r=e.getBoundingClientRect();return [r.left+r.width/2,r.top+r.height/2]})()`);
    if (!spot) throw new Error(`not there: ${selector}`);
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x: spot[0], y: spot[1], ...(type !== 'mouseMoved' && { button: 'left', clickCount: 1 }) });
  };
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: look.width ?? 1280, height: look.height ?? 800, deviceScaleFactor: 1, mobile: false });
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: look.dark ? 'dark' : 'light' }, { name: 'prefers-reduced-motion', value: 'no-preference' }] });
  const kept = { 'lumen.sidebar': JSON.stringify({ mode: 'expanded', width: 232 }), 'lumen.experiments': 'chat,tasks,notes,calendar', 'lumen.language': look.language ?? 'en' };
  await early(`if(location.protocol==='http:'&&!sessionStorage.kept){sessionStorage.kept=1;for(const [k,v] of Object.entries(${JSON.stringify(kept)}))localStorage.setItem(k,v)}`);
  await send('Page.navigate', { url: link });
  await until(`document.querySelector('main h1, main h2, main textarea')`);
  await wait(900);
  return { send, run, until, early, press, toggleSidebar };
}
