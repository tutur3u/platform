import { setTimeout as sleep } from 'node:timers/promises';

// Match loaded content, never the page title in the sidebar.
const pages = [
  ['AI models and keys', '^OpenAI$'],
  ['Memory', '^Use memories in chats$'],
  ['Projects', '^You can see your projects here'],
  ['Datasets', '^These are the datasets of '],
  ['Data and backup', '^These are the backups of '],
  ['History', '^This is what changed in '],
  ['My profile', '^This is your profile in '],
  ['Chat display', '^Show thinking and tool details$'],
];

// An earlier successful read can leave content beside an error. Versions 1.1.0
// and 1.1.1 have other words for an engine that did not start.
const failureOf = (shown) =>
  [
    'This page stopped working',
    'The list of your keys can’t be read',
    shown === EARLIER_PAGES
      ? 'Tuturuuu couldn’t open the local data'
      : 'AI isn’t ready yet. Please try again.',
  ].join('|');

/** What versions 1.1.0 and 1.1.1 show. The first page is that of the keys. */
export const EARLIER_PAGES = pages;

/**
 * A hint on Home and the notice about an update have a button of the same name,
 * and may come first. So this goes on until the page of the keys is not listed.
 */
export async function leaveSettings(started, keys) {
  const isOpen = () => started.shows('^' + keys + '$', 0);
  for (let press = 0; press < 4 && isOpen(); press += 1) {
    if (!started.hands('press', '^Close$')) break;
    await sleep(700);
  }
  return !isOpen();
}

export async function settingsFirst(
  started,
  product,
  press,
  check,
  engineReady,
  engineCold,
  shown = EARLIER_PAGES
) {
  const keys = shown[0][0];
  press(started.hands('menu', product, 'Settings…'), 'Open Settings');
  check(started.shows('^' + keys + '$', 30), 'Missing model settings');
  check(engineCold(), 'The engine was already running');
  for (const [name, content] of shown) {
    press(started.hands('press', '^' + name + '$'), 'Open ' + name);
    if (content === null) continue;
    const loaded = () => started.hasOnly(content, failureOf(shown));
    if (name === keys)
      check(
        await engineReady(120),
        'Settings did not start the expected engine'
      );
    check(loaded(), name + ' stopped working');
    if (name === keys) {
      check(loaded(), 'Model settings stopped after startup');
    }
  }
  press(await leaveSettings(started, keys), 'Leave Settings');
}
