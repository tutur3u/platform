// Usage: customer.mjs, on a hosted Mac only.
// Gets the public app as a new customer does: Safari downloads the disk image,
// Finder copies the app, and macOS asks about a file from the internet. It has
// no key. What our helper can't press is NOT TESTED, never a pass.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { DESKTOP, FILES } from '../../lumen-packs/desktop.mjs';
import {
  assertFresh,
  assertNoPrompt,
  isThere,
  newKeychain,
  PATHS,
  picture,
  prompts,
  PUBLIC,
  run,
  Started,
  step,
  until,
  works,
} from './mac.mjs';
import { GREEN, NOT_TESTED, RED, Stop } from './words.mjs';

const ADDRESS = `https://tuturuuu.com${DESKTOP}`;
const image = join(homedir(), 'Downloads', FILES.image.name);
const isFromInternet = (path) =>
  works('xattr', '-p', 'com.apple.quarantine', path);
const need = (isDone, word, what) => {
  if (!isDone) throw new Stop(word, what);
};

await step('fresh Mac', () => {
  assertFresh(PUBLIC);
  need(!isThere(image), NOT_TESTED, 'The image was here before');
  newKeychain();
});
await step('download in Safari', async () => {
  const response = await fetch(`${ADDRESS}latest.json`, {
    redirect: 'error',
    signal: AbortSignal.timeout(30_000),
  });
  const { files } = await response.json();
  run('open', '-a', 'Safari', `${ADDRESS}latest/${FILES.image.name}`);
  const isThere = await until(240, () => {
    if (existsSync(image) && !existsSync(`${image}.download`)) return true;
    try {
      const safari = run('pgrep', '-x', 'Safari').trim().split('\n')[0];
      // Safari asks once whether this website may download.
      if (works(PATHS.hands, safari, 'wait', '0', '^Allow$'))
        works(PATHS.hands, safari, 'press', '^Allow$');
    } catch {
      // Safari is not there yet.
    }
    return false;
  });
  picture('safari');
  need(isThere, NOT_TESTED, 'Safari did not download the image');
  const sum = createHash('sha256').update(readFileSync(image)).digest('hex');
  need(sum === files.image.sha256, RED, 'Safari got another file');
  need(isFromInternet(image), NOT_TESTED, 'The image has no mark');
});
await step('copy to Applications', async () => {
  run('open', image);
  const volume = await until(60, () =>
    readdirSync('/Volumes').find((name) =>
      existsSync(join('/Volumes', name, `${PUBLIC.name}.app`))
    )
  );
  picture('image');
  need(volume, RED, 'The image did not open');
  const from = join('/Volumes', volume, `${PUBLIC.name}.app`);
  need(
    works(
      'osascript',
      '-e',
      `tell application "Finder" to duplicate (POSIX file "${from}" as alias) to (POSIX file "/Applications" as alias)`
    ),
    NOT_TESTED,
    'Finder did not copy the app'
  );
  need(isFromInternet(PUBLIC.app), NOT_TESTED, 'The app has no mark');
});
await step('question of macOS', async () => {
  works('open', PUBLIC.app);
  const asker = await until(60, () =>
    prompts().find((one) => one.startsWith('CoreServicesUIAgent:'))
  );
  picture('question');
  need(asker, NOT_TESTED, 'macOS did not ask');
  need(
    works(PATHS.hands, asker.split(':')[1], 'press', '^Open$'),
    NOT_TESTED,
    'The question could not be pressed'
  );
});
await step('first start', async () => {
  const started = await Started.open(PUBLIC);
  await started.firstPage();
  await started.quit();
  assertNoPrompt();
});
writeFileSync(PATHS.word, GREEN);
console.log('PASS end');
process.exit(0);
