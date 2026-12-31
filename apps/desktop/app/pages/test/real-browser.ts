import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compileAssets } from '../src/server/assets';

const PLACES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
];

/** What the page is told for each call. A call without an answer fails. */
export type Answers = Record<string, unknown>;

async function until<T>(
  look: () => Promise<T>,
  what: string
): Promise<NonNullable<T>> {
  const end = Date.now() + 20_000;
  for (;;) {
    const found = await look();
    if (found) return found;
    if (Date.now() > end) throw new Error(`Never there: ${what}`);
    await Bun.sleep(50);
  }
}

/**
 * The real pages in the Chrome of this computer, without a window of their own.
 * Only a browser knows how tall something is and what scrolls. Everything the
 * page is told is made up, and it can reach nothing but this test.
 */
export async function openBrowser() {
  const chrome = PLACES.find((place) => existsSync(place));
  if (!chrome) throw new Error('This test needs Google Chrome');
  const assets = await compileAssets(true);
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request) {
      const asset = assets[new URL(request.url).pathname];
      if (!asset) return new Response(null, { status: 404 });
      return new Response(asset.body, {
        headers: { 'content-type': asset.type },
      });
    },
  });
  const folder = mkdtempSync(join(tmpdir(), 'real-browser-'));
  const browser = Bun.spawn(
    [
      chrome,
      '--headless=new',
      '--remote-debugging-port=0',
      `--user-data-dir=${folder}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--disable-component-update',
      '--disable-sync',
      '--use-mock-keychain',
      '--password-store=basic',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
      'about:blank',
    ],
    { stdout: 'ignore', stderr: 'ignore' }
  );
  let socket: WebSocket | undefined;
  const close = async () => {
    socket?.close();
    browser.kill();
    await browser.exited;
    await server.stop(true);
    rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
  };
  try {
    const port = Bun.file(join(folder, 'DevToolsActivePort'));
    const [number, path] = await until(async () => {
      const lines = (await port.exists()) ? (await port.text()).split('\n') : [];
      return lines[1] ? lines : null;
    }, 'Chrome');
    const wire = new WebSocket(`ws://127.0.0.1:${number}${path}`);
    socket = wire;
    await new Promise((resolve, reject) => {
      wire.onopen = resolve;
      wire.onerror = () => reject(new Error('Chrome does not answer'));
    });
    let last = 0;
    const waiting = new Map<number, (answer: any) => void>();
    wire.onmessage = ({ data }) => {
      const answer = JSON.parse(String(data));
      waiting.get(answer.id)?.(answer);
      waiting.delete(answer.id);
    };
    const send = async (method: string, params: object, sessionId?: string) => {
      const id = ++last;
      const answer = await new Promise<any>((resolve) => {
        waiting.set(id, resolve);
        wire.send(JSON.stringify({ id, method, params, sessionId }));
      });
      if (answer.error) throw new Error(`${method}: ${answer.error.message}`);
      return answer.result;
    };
    /** Loads a page anew, in a window of this size. */
    const open = async (
      place: string,
      size: { width: number; height: number },
      answers: Answers
    ) => {
      const { targetId } = await send('Target.createTarget', {
        url: 'about:blank',
      });
      const { sessionId } = await send('Target.attachToTarget', {
        targetId,
        flatten: true,
      });
      const ask = (method: string, params: object = {}) =>
        send(method, params, sessionId);
      await ask('Page.enable');
      await ask('Emulation.setDeviceMetricsOverride', {
        ...size,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await ask('Page.addScriptToEvaluateOnNewDocument', {
        source: `{
          const answers = ${JSON.stringify(answers)};
          const listen = () => () => {};
          window.tuturuuu = {
            call: async (name) =>
              Object.hasOwn(answers, name)
                ? { ok: true, value: answers[name] }
                : { ok: false, why: 'failed' },
            onChange: listen, onClear: listen, onSave: listen, onGo: listen,
            side: { show() {}, focus() {}, onEvent: listen, onAsk: listen },
          };
        }`,
      });
      await ask('Page.navigate', { url: `${server.url}#${place}` });
      const run = async (code: string) => {
        const { result, exceptionDetails } = await ask('Runtime.evaluate', {
          expression: code,
          awaitPromise: true,
          returnByValue: true,
        });
        if (exceptionDetails)
          throw new Error(
            exceptionDetails.exception?.description ?? exceptionDetails.text
          );
        return result.value;
      };
      return {
        run,
        /** Until this code says yes. */
        until: (code: string) => until(() => run(code), `${place}: ${code}`),
        close: () => send('Target.closeTarget', { targetId }),
      };
    };
    return { open, close };
  } catch (error) {
    await close();
    throw error;
  }
}
