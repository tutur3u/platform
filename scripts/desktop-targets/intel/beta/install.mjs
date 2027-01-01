import { randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  picture,
  run,
  until,
  works,
} from '../../../desktop-canary/signed-use/mac.mjs';
import { NOT_TESTED } from '../../../desktop-canary/signed-use/words.mjs';
import { PRODUCT } from '../../../desktop-nightly/app-info.mjs';
import { image as DISK_IMAGE } from './approval.mjs';
import { need, TARGET } from '../../../desktop-stable/made-up.mjs';
import { copyScript, markOfBrowser } from '../../../desktop-stable/proof.mjs';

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
