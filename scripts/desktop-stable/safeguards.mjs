// People come to this version with data of version 1.0. The source has to warn
// them before it opens that data, and it may not hold what is off for
// everybody. This reads the source and changes nothing.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const APP = 'apps/desktop/app';

/** What stays off for everybody, and the file that says so. */
export const OFF = {
  'src/main/config.ts': [
    'LUMEN_MICROPHONE',
    'LUMEN_STARTS_ALONG',
    'LUMEN_WINDOW',
    'LUMEN_OFFLINE',
    'BROWSER_SIGN_IN_READY',
  ],
  'src/main/key-window/key-apps.ts': ['AI_KEYS_HERE'],
  'src/shared/team/screens.ts': ['TEAM_HERE'],
  'pages/src/voice/local-catalog.ts': ['LOCAL_SPEECH'],
};

/** Each pattern has to stand in its file. The name is what the log says. */
export const NEEDED = [
  {
    name: 'the question before the data of 1.0 is opened',
    file: 'src/main/older-data.ts',
    patterns: [
      /export async function mayStart\(/u,
      /if \(channel !== 'stable'\) return true;/u,
      /buttons: \[text\.olderQuit, text\.olderGoOn\]/u,
      /defaultId: 0,\s+cancelId: 0,/u,
    ],
  },
  {
    name: 'the start that waits for that answer',
    file: 'src/main/main.ts',
    patterns: [
      /!\(\s*await mayStart\(app\.getPath\('userData'\), text\)\s*\)/u,
      /\.whenReady\(\)\s*\.then\((?:begin|async \(\) =>\s*\(await returnsToLastBuild\(isPlain\)\) \? app\.quit\(\) : begin\(\)\s*)\)/u,
    ],
  },
  {
    name: 'the words of that question, in both languages',
    file: 'src/main/strings.ts',
    patterns: [
      /olderTitle: 'Before you use this new version'/u,
      /olderTitle: 'Trước khi bạn dùng phiên bản mới này'/u,
    ],
  },
  {
    name: 'the updater that asks only once for an administrator',
    file: 'src/main/updater.ts',
    // The betas are still made from a source that calls this a refusal. There, no
    // further try follows in the same run. Here, only the person can ask for one.
    patterns: [
      /refused \|\|= isRefused\(error\)[^]+\|\| refused\) return;[^]+REFUSED[^\n]*= \[-60006, -60005\]|declined \|\|= isDeclined\(error\)[^]+\|\| refused \|\| declined\) return;[^]+DECLINED[^\n]*= \[-60006, -60005\]/u,
    ],
  },
];

export function assertOff(folder) {
  for (const [file, names] of Object.entries(OFF)) {
    const text = readFileSync(join(folder, APP, file), 'utf8');
    for (const name of names) {
      const lines = text.match(
        new RegExp(`^export const ${name}\\b.*$`, 'gmu')
      );
      if (lines?.join() !== `export const ${name}: boolean = false;`)
        throw new Error(`This is not off for everybody: ${name}`);
    }
  }
}

/** The names of what is missing, so that one run tells all of it. */
export function missingSafeguards(folder) {
  return NEEDED.filter(({ file, patterns }) => {
    const path = join(folder, APP, file);
    if (!existsSync(path)) return true;
    const text = readFileSync(path, 'utf8');
    return !patterns.every((pattern) => pattern.test(text));
  }).map(({ name }) => name);
}

export function assertSafeguards(folder) {
  // This signer does not yet bind the Stable engine to a launch pin.
  const main = join(folder, APP, 'src/main');
  if (
    existsSync(join(main, 'engine/verified-launch.ts')) ||
    /authorizeBuild|signedIdentity/u.test(
      readFileSync(join(main, 'lumen-start.ts'), 'utf8')
    )
  )
    throw new Error(
      'Stable needs a matching signed engine identity and launch pin'
    );
  const missing = missingSafeguards(folder);
  if (missing.length)
    throw new Error(
      `The source is not ready for people: ${missing.join('; ')}`
    );
}
