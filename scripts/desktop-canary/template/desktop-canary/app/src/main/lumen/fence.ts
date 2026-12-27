import { realpathSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { DATA_NAME } from '../config.ts';

/** A path as the beginning of a pattern that means exactly this text. */
function plain(path: string): string {
  // The system's rules have no way to write these two in a pattern.
  if (/["\n]/.test(path)) throw new Error('This folder cannot be closed');
  return path.replace(/[^\w/ -]/g, '\\$&');
}

/**
 * The same pattern for capital and small letters. The rules know a file that is
 * there by its real name. One that comes later has the name that it is given,
 * and the disk of a Mac takes `.ZSHRC` for `.zshrc`.
 */
const anyCase = (pattern: string): string =>
  pattern.replace(
    /[a-z]/gi,
    (letter) => `[${letter.toLowerCase()}${letter.toUpperCase()}]`
  );

/** Data folders of our other apps. A name ends there, or another one begins. */
const OTHERS = ['Nightly', 'Desktop[^/]*', 'Canary', 'Canary Trial']
  // Beside each, what a start with a switch keeps.
  .flatMap((name) => [name, `${name} Test`])
  .filter((name) => DATA_NAME !== `Tuturuuu ${name}`)
  .join('|');

/** Folders of the separate Lumen and of our other apps, and all of this app. */
const closedIn = (home: string): string[] =>
  [
    '/\\.lumen',
    '/\\.local/share/lumen',
    '/Library/Application Support/Lumen',
    `/Library/Application Support/Tuturuuu (${OTHERS})(/|$)`,
    `/Library/Application Support/${plain(DATA_NAME)}(/|$)`,
  ].map((name) => `^${plain(home)}${anyCase(name)}`);

/** The one place of this app that is the engine's. It finds the way there. */
const openIn = (home: string): string[] => {
  const app = `^${plain(home)}/Library/Application Support/${plain(DATA_NAME)}`;
  return [
    `(allow file-read-metadata (regex #"${app}$"))`,
    `(allow file* (regex #"${app}/Lumen(/|$)"))`,
  ];
};

const AROUND = [
  '/\\.local',
  '/\\.local/share',
  '/\\.config',
  '/Library',
  '/Library/Application Support',
];

/**
 * The rules go by names. Under another name of a folder around them, the
 * closed ones would be open, so these folders keep their names. If one is
 * missing, nobody in here makes it, as a link to somewhere else for example.
 * The engine's own folder and the data in it stay in their places too. The app
 * makes both before it starts the engine, and goes by their names later.
 */
const aroundIn = (home: string): string[] => {
  const own = `/Library/Application Support/${plain(DATA_NAME)}/Lumen`;
  return ['', ...AROUND, own, `${own}/data`].map(
    (name) => `^${plain(home)}${anyCase(name)}$`
  );
};

/**
 * The disk takes some other signs for a letter too, such as a long s for an s.
 * The rules know such a sign as that letter. In case one is missed, no new name
 * beside the ones that count here has any other sign beyond ASCII.
 */
const strangeIn = (home: string): string[] =>
  ['/\\.', `(${AROUND.join('|')})/`].map(
    (name) => `^${plain(home)}${name}[^/]*[^ -~][^/]*$`
  );

/** What macOS or a terminal starts later by itself, and then without a fence. */
const startedLaterIn = (home: string): string[] =>
  [
    '/Library/LaunchAgents(/|$)',
    // zsh takes the compiled one if there is one.
    '/\\.(zshenv|zprofile|zshrc|zlogin|zlogout)(\\.zwc)?$',
    '/\\.(bash_profile|bash_login|bash_logout|bashrc|profile)$',
    // The Terminal goes on with these when it opens again.
    '/\\.(zsh|bash)_sessions(/|$)',
    // fish reads its own files here, and there those that others bring along.
    '/\\.config/fish(/|$)',
    '/\\.local/share/fish(/|$)',
    // The Terminal's settings can name a program for every new window.
    '/Library/Preferences(/|$)',
  ].map((name) => `^${plain(home)}${anyCase(name)}`);

/**
 * The usual ways to have a program opened outside of the fence, or to steer
 * another one. This is a list, so it holds for what is named here.
 */
const ASKING_OTHERS = [
  '(deny lsopen)',
  '(deny appleevent-send)',
  // A job is started by the system, so it would have no fence.
  '(deny job-creation)',
  // The two services of macOS that save settings for whoever asks. Without them
  // a program has to write the file itself.
  '(deny mach-lookup (global-name "com.apple.cfprefsd.agent") (global-name "com.apple.cfprefsd.daemon"))',
  '(deny process-exec* (literal "/usr/bin/open") (literal "/bin/launchctl"))',
];

/**
 * Nothing goes out: no connection, not even to this computer, no look-up of a
 * name, and nobody else is asked to do it. The app still reaches the engine,
 * because that connection comes in.
 */
const NOTHING_OUT = [
  '(deny network*)',
  '(allow network-bind network-inbound (local ip "localhost:*"))',
  '(allow network-bind network-inbound (local unix-socket))',
  '(deny mach-lookup (global-name-regex #"^com\\.apple\\.nsurlsessiond"))',
  '(deny process-exec* (literal "/usr/bin/osascript"))',
];

/**
 * What stands before the engine's program when it is started. macOS holds the
 * engine and everything it starts to these rules, and nothing in there can
 * lift them. If they can't be set, this ends and the program never runs.
 */
export function fence(
  isOnline: boolean,
  alsoClosed: string[] = [],
  // The first follows a variable, so the one of the account is closed too.
  homes = [homedir(), userInfo().homedir]
): string[] {
  const own = [...new Set(homes.map((home) => realpathSync(home)))];
  const closed = own.flatMap(closedIn);
  const all = (paths: string[]) =>
    paths.map((path) => `(regex #"${path}")`).join(' ');
  // Such a folder may come later, so only the one around it has to be there.
  const more = alsoClosed.map((path) => {
    const around = realpathSync(dirname(path));
    return `^${plain(join(around, '/'))}${anyCase(plain(basename(path)))}(/|$)`;
  });
  const rules = [
    '(version 1)',
    '(allow default)',
    `(deny file* ${all(closed)})`,
    // The last rule that fits counts, so what is closed in there comes after.
    ...own.flatMap(openIn),
    ...(more.length ? [`(deny file* ${all(more)})`] : []),
    `(deny file-write-create file-write-unlink ${all(own.flatMap(aroundIn))})`,
    `(deny file-write-create ${all(own.flatMap(strangeIn))})`,
    // Under a second name, such a file could be written after all.
    `(deny file-write* file-link ${all(own.flatMap(startedLaterIn))})`,
    // The engine looks for its own processes. This program of the system runs
    // with other rights, so macOS starts it only outside the fence.
    '(allow process-exec (literal "/bin/ps") (with no-sandbox))',
    ...ASKING_OTHERS,
    ...(isOnline ? [] : NOTHING_OUT),
  ];
  return ['/usr/bin/sandbox-exec', '-p', rules.join('\n')];
}
