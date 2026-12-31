import { readFile } from 'node:fs/promises';
import type { Language } from '../../page/dates.ts';
import { iconShapes } from '../../page/icons.ts';

/** The one private address of the screens. No website can open it. */
export const SCHEME = 'tuturuuu-app';
const HOST = 'this-mac';
export const OWN_ORIGIN = `${SCHEME}://${HOST}`;
export const PAGE_URL = `${OWN_ORIGIN}/`;
export const MESSAGE_URL = `${OWN_ORIGIN}/message`;

/** The modules of the page. A test compares them with the folder. */
export const MODULES = [
  'agenda',
  'api',
  'calendar',
  'calview',
  'dates',
  'dom',
  'draft',
  'find',
  'home',
  'nextdays',
  'panel',
  'room',
  'saver',
  'side',
  'start',
  'tasklists',
  'taskrow',
  'tasks',
  'text',
  'undo',
];

/** What it shares with the other pages of the app. */
const SHARED = ['side/list', 'side/plain', 'home-layout', 'home-editor'];

/** Quarter hours of a day and places side by side, as the drawings name them. */
function gridStyles(): string {
  const rows = Array.from(
    { length: 96 },
    (_, at) =>
      `[data-from='${at + 1}']{grid-row-start:${at + 1}}[data-span='${at + 1}']{grid-row-end:span ${at + 1}}`
  );
  const lanes = [1, 2, 3, 4, 6, 12].flatMap((of) =>
    Array.from(
      { length: of },
      (_, at) =>
        `.event[data-lane='${at + 1}/${of}']{grid-column:${(at * 12) / of + 1}/span ${12 / of}}`
    )
  );
  return [...rows, ...lanes].join('\n');
}

/**
 * The page may load its own files and nothing else. "sandbox" gives it an
 * origin of its own, so it shares nothing with any other page.
 */
const POLICY = {
  page: "sandbox allow-scripts; default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'",
  message:
    "default-src 'none'; style-src 'self'; font-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'",
};

function document(language: Language, body: string, script = ''): string {
  return `<!doctype html>
<html lang="${language}">
<meta charset="utf-8">
<meta name="color-scheme" content="light dark">
<title>Tuturuuu</title>
<link rel="stylesheet" href="/this-mac.css">
<link rel="stylesheet" href="/more.css">
<link rel="stylesheet" href="/home.css">
<link rel="stylesheet" href="/grid.css">
${script}
<body>${iconShapes()}${body}</body>
</html>`;
}

const asset = (name: string) =>
  new URL(`../../../assets/this-mac/${name}`, import.meta.url);
const module = (name: string) =>
  new URL(`../../page/${name}.js`, import.meta.url);

const shared = (name: string) =>
  new URL(`../../shared/${name}.js`, import.meta.url);

const FILES = new Map<string, [type: string, file: URL]>([
  ['/this-mac.css', ['text/css', asset('this-mac.css')]],
  ['/home.css', ['text/css', asset('home.css')]],
  ['/more.css', ['text/css', asset('more.css')]],
  ['/nunito.ttf', ['font/ttf', asset('nunito.ttf')]],
  ...MODULES.map((name): [string, [string, URL]] => [
    `/${name}.js`,
    ['text/javascript', module(name)],
  ]),
  ...SHARED.map((name): [string, [string, URL]] => [
    `/shared/${name}.js`,
    ['text/javascript', shared(name)],
  ]),
]);

/** Answers from this fixed list. `message` is the page the app shows now. */
export async function answer(
  address: string,
  language: Language,
  message: () => string
): Promise<Response> {
  const { host, pathname } = new URL(address);
  const reply = (
    body: string | Uint8Array<ArrayBuffer>,
    type: string,
    policy = POLICY.message
  ) =>
    new Response(body, {
      headers: {
        'content-type': `${type}; charset=utf-8`,
        'content-security-policy': policy,
        'x-content-type-options': 'nosniff',
        'x-dns-prefetch-control': 'off',
        // The page has no origin, so its own modules and font count as foreign.
        'access-control-allow-origin': '*',
        'cache-control': 'no-store',
      },
    });
  if (host !== HOST) return new Response(null, { status: 404 });
  if (pathname === '/')
    return reply(
      document(language, '', '<script type="module" src="/start.js"></script>'),
      'text/html',
      POLICY.page
    );
  if (pathname === '/message')
    return reply(document(language, message()), 'text/html');
  if (pathname === '/grid.css') return reply(gridStyles(), 'text/css');
  const found = FILES.get(pathname);
  if (!found) return new Response(null, { status: 404 });
  return reply(new Uint8Array(await readFile(found[1])), found[0]);
}
