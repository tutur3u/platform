import { readFile } from 'node:fs/promises';
import type { Language } from '../../page/dates.ts';
import { iconShapes } from '../../page/icons.ts';
import { gridStyles } from '../../shared/calendar-grid.ts';

/** The one private address of the screens. No website can open it. */
export const SCHEME = 'tuturuuu-app';
const HOST = 'this-mac';
export const OWN_ORIGIN = `${SCHEME}://${HOST}`;
export const PAGE_URL = `${OWN_ORIGIN}/`;
export const MESSAGE_URL = `${OWN_ORIGIN}/message`;

/** The modules of the page. A test compares them with the folder. */
export const MODULES = [
  'addtask',
  'agenda',
  'api',
  'bin',
  'calendar',
  'calview',
  'charts',
  'counted',
  'dates',
  'dom',
  'draft',
  'family',
  'find',
  'home',
  'hue',
  'nextdays',
  'panel',
  'picktask',
  'question',
  'room',
  'saver',
  'side',
  'sound',
  'start',
  'subtasks',
  'tasklists',
  'taskrow',
  'tasks',
  'text',
  'undo',
  'widgets',
];

/** What it shares with the other pages of the app. */
export const SHARED = [
  'choices/calls',
  'home-editor',
  'home-layout',
  'most-rows',
  'side/list',
  'side/plain',
];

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
