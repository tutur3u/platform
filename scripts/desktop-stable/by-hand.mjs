// Puts the release in the place of version 1.0 as a person does who got the
// disk image from the website: open it, drag the app into Applications, replace
// the older one, open the new one and answer macOS. Hosted Macs only.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  note,
  PATHS,
  picture,
  prompts,
  run,
  Started,
  until,
  works,
} from '../desktop-canary/signed-use/mac.mjs';
import { NOT_TESTED } from '../desktop-canary/signed-use/words.mjs';
import { PRODUCT } from '../desktop-nightly/app-info.mjs';
import { DISK_IMAGE } from '../desktop-nightly/release-files.mjs';
import { appNow, assertStopped, need, TARGET } from './made-up.mjs';
import { copyScript, markOfBrowser } from './proof.mjs';

const MARK = 'com.apple.quarantine';
const NAME = `${PRODUCT}.app`;
const isFromInternet = (path) => works('xattr', '-p', MARK, path);

/** The volumes with the app in them. */
const volumes = () =>
  readdirSync('/Volumes')
    .map((name) => join('/Volumes', name))
    .filter((path) => existsSync(join(path, NAME)));

/** The older app has to be closed. Finder replaces it as a whole. */
export async function dragFrom(release) {
  need(!volumes().length, 'Such an image is open already', NOT_TESTED);
  const downloads = join(homedir(), 'Downloads');
  mkdirSync(downloads, { recursive: true });
  const image = join(downloads, DISK_IMAGE);
  copyFileSync(join(release, DISK_IMAGE), image);
  // Nobody can download these files yet, so they get the mark of a browser.
  run('xattr', '-w', MARK, markOfBrowser(Date.now(), randomUUID()), image);
  run('open', image);
  const volume = await until(90, () => volumes()[0]);
  picture('disk-image');
  need(volume, 'The disk image did not open');
  // Where people drag the app to.
  need(existsSync(join(volume, 'Applications')), 'Applications is not there');
  need(
    works('osascript', '-e', copyScript(join(volume, NAME))),
    'Finder did not replace the app',
    NOT_TESTED
  );
  run('hdiutil', 'detach', volume);
  need(isFromInternet(TARGET.app), 'The app has no mark', NOT_TESTED);
}

/**
 * The first start after that. macOS may ask about a file from the internet, and
 * says no to an app that it does not trust. The app has to run in Applications,
 * because macOS can also start a hidden copy of it, which cannot update itself.
 * While macOS asks, the process of the app is there already but is held. So the
 * app has started only once it has a window and macOS asks nothing more. This
 * looks at windows alone: asking for the page again and again keeps macOS from
 * ever reading it.
 */
export async function openDragged() {
  await assertStopped('Something of the app still runs');
  return openAsked(TARGET.app, () => {
    const pid = appNow();
    return pid && new Started(TARGET, pid);
  });
}

/** `find` returns the start once its process is there, wherever it runs. */
export async function openAsked(path, find) {
  const since = Date.now();
  // It can wait for the answer, so nothing here waits for it.
  spawn('open', ['-a', path], {
    detached: true,
    env: { HOME: homedir(), PATH: '/usr/bin:/bin' },
    stdio: 'ignore',
  })
    .on('error', () => {})
    .unref();
  let hasAsked = false;
  let isOpened = false;
  const started = await until(180, () => {
    const asker = prompts().find((one) =>
      one.startsWith('CoreServicesUIAgent:')
    );
    if (asker) {
      if (!hasAsked) picture('question-about-the-download');
      hasAsked = true;
      // First it only says that it is checking the app, without this button.
      if (works(PATHS.hands, asker.split(':')[1], 'press', '^Open$'))
        isOpened = true;
      return null;
    }
    const running = find();
    if (!running) return null;
    const windows = running.asked('windows');
    return /^Windows: [1-9]/u.test(windows ?? '') && running;
  });
  note(`macOS asked about the download: ${hasAsked}, opened: ${isOpened}`);
  need(started, 'The new app did not start');
  return Object.assign(started, { since });
}
