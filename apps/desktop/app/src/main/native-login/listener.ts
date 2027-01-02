import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';

const HOST = '127.0.0.1';
const PATH = '/signed-in';
const VALUE = /^[\w-]{43}$/;

const WORDS = {
  en: ['Continue in Tuturuuu', 'You can close this tab.'],
  vi: ['Tiếp tục trong Tuturuuu', 'Bạn có thể đóng thẻ này.'],
} as const;

const STYLE =
  'body{margin:0;min-height:100vh;display:grid;place-content:center;gap:.5rem;padding:1rem;text-align:center;font:1rem/1.5 system-ui,sans-serif;color-scheme:light dark}h1{margin:0;font-size:1.25rem}p{margin:0;opacity:.75}';
const STYLE_HASH = createHash('sha256').update(STYLE).digest('base64');

const HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-store',
  'content-security-policy': `default-src 'none'; style-src 'sha256-${STYLE_HASH}'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'`,
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  connection: 'close',
};

/** Fixed words only. Nothing of the request is ever in it. */
function donePage(language: 'en' | 'vi'): string {
  const [title, text] = WORDS[language];
  return `<!doctype html><html lang="${language}"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><style>${STYLE}</style><h1>${title}</h1><p>${text}</p></html>`;
}

/** The one code and the one state of an address, if it has nothing else. */
function valuesOf(url: string | undefined): [string, string] | null {
  if (!url?.startsWith(`${PATH}?`)) return null;
  const given = new URLSearchParams(url.slice(PATH.length + 1));
  const [code, state] = [given.get('code'), given.get('state')];
  return [...given].length === 2 &&
    code &&
    state &&
    VALUE.test(code) &&
    VALUE.test(state)
    ? [code, state]
    : null;
}

export type Return = {
  port: number;
  /** The code that came back, once. Null when it closed before. */
  code: Promise<string | null>;
  close(): void;
};

/**
 * Where the browser brings the answer of one sign-in: an address that only this
 * computer can reach, on a port that the system picks. Any program and any page
 * here may call it, so whatever isn't the answer gets a plain 404 and changes
 * nothing. The first call with the right state ends it, and so does `close`.
 */
export async function openReturn(
  state: string,
  language: 'en' | 'vi'
): Promise<Return> {
  let settle: (code: string | null) => void = () => {};
  const code = new Promise<string | null>((resolve) => (settle = resolve));
  let isOver = false;
  let port = 0;
  const expected = Buffer.from(state);
  const server = createServer(
    {
      maxHeaderSize: 16_384,
      headersTimeout: 5000,
      requestTimeout: 5000,
      connectionsCheckingInterval: 1000,
    },
    (request, response) => {
      const values =
        !isOver &&
        request.method === 'GET' &&
        request.headers.host === `${HOST}:${port}`
          ? valuesOf(request.url)
          : null;
      if (!values || !timingSafeEqual(Buffer.from(values[1]), expected)) {
        response.writeHead(404, { connection: 'close' }).end();
        return;
      }
      isOver = true;
      // No new call from here on. This one still gets its page.
      server.close();
      response.writeHead(200, HEADERS).end(donePage(language), () => {
        server.closeAllConnections();
      });
      settle(values[0]);
    }
  );
  server.maxConnections = 16;
  const close = () => {
    isOver = true;
    server.close();
    server.closeAllConnections();
    settle(null);
  };
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen({ host: HOST, port: 0, exclusive: true }, resolve);
  });
  server.on('error', close);
  const address = server.address();
  if (typeof address !== 'object' || !address || address.port < 1024) {
    close();
    throw new Error('No port for the answer of the browser');
  }
  port = address.port;
  return { port, code, close };
}
