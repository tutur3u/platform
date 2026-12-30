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

// An earlier successful read can leave content beside an error.
const failure = [
  'This page stopped working',
  'The list of your keys can’t be read',
  'Tuturuuu couldn’t open the local data',
].join('|');

export async function settingsFirst(
  started,
  product,
  press,
  check,
  engineReady,
  engineCold
) {
  press(started.hands('menu', product, 'Settings…'), 'Open Settings');
  check(started.shows('^AI models and keys$', 30), 'Missing model settings');
  check(engineCold(), 'The engine was already running');
  for (const [name, content] of pages) {
    press(started.hands('press', '^' + name + '$'), 'Open ' + name);
    const loaded = () => started.hasOnly(content, failure);
    if (name === 'AI models and keys')
      check(
        await engineReady(120),
        'Settings did not start the expected engine'
      );
    check(loaded(), name + ' stopped working');
    if (name === 'AI models and keys') {
      check(loaded(), 'Model settings stopped after startup');
    }
  }
  press(started.hands('press', '^Close$'), 'Leave Settings');
}
