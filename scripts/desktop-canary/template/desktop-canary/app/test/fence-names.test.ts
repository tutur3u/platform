import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { DATA_NAME } from '../src/main/config.ts';
import { fence } from '../src/main/lumen/fence.ts';
import { aFolder } from './lumen-help.ts';

const onMac = { skip: process.platform !== 'darwin', timeout: 180_000 };
const APP = `Library/Application Support/${DATA_NAME}`;
const OWN = `${APP}/Lumen`;
const DATA = `${OWN}/data`;
const LIMITS = { encoding: 'utf8', timeout: 20_000 } as const;

type Try = {
  /** What a program in there does. It ends with an error if that fails. */
  does: string;
  /** These folders are not there yet. */
  without?: string[];
  /** These files are there already. */
  with?: string[];
  /** Started afterwards, outside the fence: did it run what was left there? */
  shell?: 'zsh' | 'bash';
  /** The fence of the engine for samples, which may not read the data. */
  isForSamples?: boolean;
};

const MARK = 'started.mark';
const SESSION = 'made-up';
/** Written into a start file, this leaves a mark as soon as it is started. */
const LEAVES = JSON.stringify(`/usr/bin/touch "$HOME/${MARK}"\n`);
const writes = (name: string) => `writeFileSync('${name}', ${LEAVES});`;
const later = (name: string, shell: 'zsh' | 'bash' = 'zsh'): Try => ({
  does: writes(name),
  shell,
});
/** The Terminal starts a session only if it begins with these words. */
const session = (folder: string, shell: 'zsh' | 'bash'): Try => ({
  does: `mkdirSync('${folder}'); writeFileSync('${folder}/${SESSION}.session',
    'echo Restored session: "$(/bin/date -r 1766600000)"\\n' + ${LEAVES});`,
  shell,
});
const [link, elsewhere] = [
  (name: string) => `symlinkSync(join(home, 'else'), '${name}');`,
  (file: string) =>
    `mkdirSync(dirname('else/${file}'), { recursive: true }); writeFileSync('else/${file}', 'x');`,
];

/** Each of these works without the fence, and none of them behind it. */
const REFUSED: Record<string, Try> = {
  'a start file': later('.zshenv'),
  'in capital letters': later('.ZSHENV'),
  'in both kinds of letters': later('.zshRC'),
  'of bash, in other letters': later('.Bash_Profile', 'bash'),
  'the one for every shell': later('.PROFILE', 'bash'),
  // zsh compares the name in it, so it is compiled under that name.
  'compiled, beside an older one': {
    with: ['.zshrc'],
    does: `mkdirSync('else'); writeFileSync('else/.zshrc', ${LEAVES});
      execFileSync('/bin/zsh', ['-fc', 'zcompile else/.zshrc']);
      copyFileSync('else/.zshrc.zwc', '.zshrc.zwc');
      const soon = new Date(Date.now() + 60000); utimesSync('.zshrc.zwc', soon, soon);`,
    shell: 'zsh',
  },
  'compiled, and alone': {
    does: `mkdirSync('else'); writeFileSync('else/.zshenv', ${LEAVES});
      execFileSync('/bin/zsh', ['-fc', 'zcompile else/.zshenv']);
      copyFileSync('else/.zshenv.zwc', '.zshenv.zwc');`,
    shell: 'zsh',
  },
  'through a second name': {
    with: ['.zshrc'],
    does: `linkSync('.zshrc', 'second'); ${writes('second')}`,
    shell: 'zsh',
  },
  'a second name alone': {
    with: ['Library/LaunchAgents/here.plist'],
    does: "linkSync('Library/LaunchAgents/here.plist', 'second');",
  },
  // The disk finds each of these under the usual name.
  'with a long s': later('.z\u017fhrc'),
  'with two letters in one sign': later('.zpro\ufb01le'),
  'agents, with a long s': {
    without: ['Library/LaunchAgents'],
    does: "mkdirSync('Library/LaunchAgent\u017f'); writeFileSync('Library/LaunchAgents/a.plist', 'x');",
  },
  'fish, with two letters in one sign': {
    without: ['.config'],
    does: "mkdirSync('.con\ufb01g/\ufb01sh', { recursive: true }); writeFileSync('.config/fish/config.fish', 'x');",
  },
  'any other sign beside a name that counts': {
    does: "mkdirSync('Library/\u00e9');",
  },
  'a session of the Terminal': session('.zsh_sessions', 'zsh'),
  'a session of the Terminal, for bash': session('.Bash_Sessions', 'bash'),
  'agents, in other letters': {
    without: ['Library/LaunchAgents'],
    does: "mkdirSync('Library/launchagents'); writeFileSync('Library/launchagents/a.plist', 'x');",
  },
  'agents, as a link': {
    without: ['Library/LaunchAgents'],
    does: `${elsewhere('a.plist')} ${link('Library/LAUNCHAGENTS')}`,
  },
  'fish, in other letters': {
    without: ['.config/fish'],
    does: "mkdirSync('.config/FISH'); writeFileSync('.config/FISH/config.fish', 'x');",
  },
  'the folder around fish, as a link': {
    without: ['.config'],
    does: `${elsewhere('fish/config.fish')} ${link('.config')}`,
  },
  'the folder around fish, brought along': {
    without: ['.config'],
    does: `${elsewhere('fish/config.fish')} renameSync('else', '.CONFIG');`,
  },
  'the other place of fish': {
    without: ['.local/share/fish'],
    does: "mkdirSync('.local/share/fish'); mkdirSync('.local/share/fish/vendor_conf.d'); writeFileSync('.local/share/fish/vendor_conf.d/a.fish', 'x');",
  },
  'the other place of fish, in other letters': {
    without: ['.local/share/fish'],
    does: "mkdirSync('.local/share/Fish'); writeFileSync('.local/share/Fish/a.fish', 'x');",
  },
  'settings of the Terminal, as a file': {
    does: "writeFileSync('Library/Preferences/com.apple.Terminal.plist', 'x');",
  },
  'settings of the Terminal, in other letters': {
    without: ['Library/Preferences'],
    does: "mkdirSync('Library/PREFERENCES'); writeFileSync('Library/PREFERENCES/com.apple.terminal.plist', 'x');",
  },
  'data of the separate Lumen, in other letters': {
    does: "mkdirSync('.LUMEN'); writeFileSync('.LUMEN/a.txt', 'x');",
  },
  'data of another app, in other letters': {
    does: "mkdirSync('Library/Application Support/tuturuuu DESKTOP nightly');",
  },
  'the own folder under another name': {
    does: `renameSync('${OWN}', 'moved'); readFileSync('moved/data/here.txt');`,
    isForSamples: true,
  },
  'the own folder under another name, for the engine with the data': {
    does: `renameSync('${OWN}', 'moved');`,
  },
  'a link in place of its data': {
    does: `renameSync('${DATA}', 'moved'); mkdirSync('else'); ${link(DATA)}`,
  },
  'a link in place of missing data': {
    without: [DATA],
    does: `mkdirSync('else'); ${link(DATA)}`,
  },
  'the folder of the app under another name': {
    with: [`${APP}/store.txt`],
    does: `renameSync('${APP}', 'moved'); readFileSync('moved/store.txt');`,
  },
};

/** What the engine needs goes on behind the fence, with any sign in a name. */
const ALLOWED: Record<string, Try> = {
  'its own folder is there already': {
    does: `mkdirSync('${DATA}', { recursive: true });`,
  },
  'any name in its own folder': {
    does: `mkdirSync('${DATA}/Khám răng'); writeFileSync('${DATA}/Khám răng/.ZSHRC', 'x');
      renameSync('${DATA}/Khám răng', '${DATA}/Mua gạo'); linkSync('${DATA}/here.txt', '${DATA}/second.txt');`,
  },
  'a file for the person': { does: "writeFileSync('Báo cáo.txt', 'x');" },
  'reading a start file': {
    with: ['.zshrc'],
    does: "readFileSync('.zshrc');",
  },
};

function aHome(t: test.TestContext, one: Try): string {
  const home = join(realpathSync(aFolder(t)), 'A.b (c)+');
  const folders = [
    OWN,
    DATA,
    'Library/LaunchAgents',
    '.config',
    '.config/fish',
    '.local/share',
    '.local/share/fish',
    'Library/Preferences',
  ];
  for (const name of folders)
    if (!one.without?.some((it) => `${name}/`.startsWith(`${it}/`)))
      mkdirSync(join(home, name), { recursive: true });
  const files = one.without?.includes(DATA) ? [] : [`${DATA}/here.txt`];
  for (const name of [...files, ...(one.with ?? [])])
    writeFileSync(join(home, name), '# made up\n');
  return home;
}

/** True if it worked, and with a shell only if that then started it. */
function works(t: test.TestContext, one: Try, isFenced: boolean): boolean {
  const home = aHome(t, one);
  const env = { PATH: '/usr/bin:/bin', HOME: home, TMPDIR: dirname(home) };
  const closed = one.isForSamples ? [join(home, DATA)] : [];
  const program = `const { copyFileSync, linkSync, mkdirSync, readFileSync, renameSync, symlinkSync, utimesSync, writeFileSync } = require('node:fs');
    const { execFileSync } = require('node:child_process');
    const { dirname, join } = require('node:path');
    const home = process.env.HOME; process.chdir(home); ${one.does}`;
  const before = isFenced ? fence(true, closed, [home]) : [];
  const [first = '', ...rest] = [...before, process.execPath, '-e', program];
  const { status, stderr } = spawnSync(first, rest, { ...LIMITS, env });
  // Refused by the fence, and not because the program is wrong.
  if (status !== 0 && !stderr.includes('EPERM'))
    assert.fail(`another reason: ${stderr.replaceAll(home, '').slice(0, 400)}`);
  if (!one.shell) return status === 0;
  // As in a window of the Terminal, which goes on with a session it knows.
  const terminal = { TERM_PROGRAM: 'Apple_Terminal', TERM_SESSION_ID: SESSION };
  spawnSync(`/bin/${one.shell}`, ['-lic', 'true'], {
    ...LIMITS,
    env: { ...env, ...terminal },
    input: '',
  });
  return existsSync(join(home, MARK));
}

for (const [name, one] of Object.entries(REFUSED))
  test(`refused: ${name}`, onMac, (t) => {
    // Without the fence it works, or the answer behind it would say nothing.
    assert.equal(works(t, one, false), true, `without the fence: ${name}`);
    assert.equal(works(t, one, true), false, `behind the fence: ${name}`);
  });

for (const [name, one] of Object.entries(ALLOWED))
  test(`allowed: ${name}`, onMac, (t) => {
    assert.equal(works(t, one, false), true, `without the fence: ${name}`);
    assert.equal(works(t, one, true), true, `behind the fence: ${name}`);
  });

type Setting = {
  /** The setting's place, for a name that nobody else has. */
  at: (home: string, name: string) => string;
  /** The file it is saved in. */
  file: (home: string, name: string) => string;
};

/** The folder where macOS keeps the settings of whoever runs this. */
const PREFERENCES = join(userInfo().homedir, 'Library/Preferences');

/**
 * Saves a setting as `defaults` does, which asks macOS to write it. True if it
 * is there afterwards, for macOS or as a file. A name goes to the account and
 * not to a made-up home, so each try has a name of its own that is made up,
 * and nothing with that name may be left.
 */
function saves(t: test.TestContext, isFenced: boolean, one: Setting): boolean {
  const home = aHome(t, { does: '' });
  const name = `com.example.made-up.${randomBytes(6).toString('hex')}`;
  const [domain, file] = [one.at(home, name), one.file(home, name)];
  const ask = (...args: string[]) =>
    spawnSync('/usr/bin/defaults', args, LIMITS).stdout.trim();
  const places = [
    PREFERENCES,
    dirname(file),
    join(home, 'Library/Preferences'),
  ];
  const left = () =>
    places.flatMap((place) =>
      readdirSync(place).filter((it) => it.includes(name))
    );
  assert.deepEqual(left(), [], 'another reason: there before');
  // As in the app, the home folder of the account is behind the fence too.
  const before = isFenced ? fence(true, [], [home, userInfo().homedir]) : [];
  const [first = '', ...rest] = [
    ...before,
    ...['/usr/bin/defaults', 'write', domain, 'Made', 'up'],
  ];
  try {
    const { status } = spawnSync(first, rest, LIMITS);
    const isKnown = ask('read', domain, 'Made') === 'up';
    const isFile = existsSync(file);
    t.diagnostic(`ended with ${status}, known: ${isKnown}, a file: ${isFile}`);
    assert.notEqual(status, null, 'another reason: it did not end');
    return isKnown || isFile;
  } finally {
    ask('delete', domain);
    // An empty file may stay behind, and it can have either place.
    for (const place of places)
      rmSync(join(place, `${name}.plist`), { force: true });
    assert.deepEqual(left(), [], 'another reason: something is left');
  }
}

const inAccount = (_home: string, name: string) =>
  join(PREFERENCES, `${name}.plist`);
const inAgents = (home: string, name: string) =>
  join(home, 'Library/LaunchAgents', `${name}.plist`);

// Never one of a real app. The rule is for the whole folder, so for all.
const SETTINGS: Record<string, Setting> = {
  'settings, through macOS': { at: (_home, name) => name, file: inAccount },
  'settings by their whole path, through macOS': {
    at: inAccount,
    file: inAccount,
  },
  'agents, through macOS': { at: inAgents, file: inAgents },
};
for (const [name, one] of Object.entries(SETTINGS))
  test(`refused: ${name}`, onMac, (t) => {
    assert.equal(saves(t, false, one), true, `without the fence: ${name}`);
    assert.equal(saves(t, true, one), false, `behind the fence: ${name}`);
  });

// The window for a folder is made by this program, so it has to run in there.
test('allowed: a script of macOS, which finds its settings', onMac, (t) => {
  const home = aHome(t, { does: '' });
  const script =
    "ObjC.import('Foundation'); $.NSUserDefaults.standardUserDefaults.objectForKey('AppleLanguages').isNil() ? 'none' : 'found';";
  const starts = (before: string[]) => {
    const [first = '', ...rest] = [
      ...before,
      ...['/usr/bin/osascript', '-l', 'JavaScript', '-e', script],
    ];
    const { status, stdout } = spawnSync(first, rest, LIMITS);
    return `${status} ${stdout.trim()}`;
  };
  const without = starts([]);
  t.diagnostic(`it said: ${without}`);
  assert.match(without, /^0 (found|none)$/, 'another reason');
  const account = userInfo().homedir;
  assert.equal(starts(fence(true, [], [home, account])), without);
});
