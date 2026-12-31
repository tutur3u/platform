import { app } from 'electron';
import {
  buildNumber,
  buildTime,
  revision,
  systemOf,
  v8Of,
  versionOf,
} from '../../shared/about.ts';
import type { AppId } from '../../shared/apps/list.ts';
import { SOURCE } from '../../shared/build.ts';
import { buildsHere, CHANNEL } from '../../shared/news/entries.ts';
import type { AppFacts } from '../../shared/settings.ts';
import { shownVersion } from '../../shared/version.ts';
import { PRODUCT_NAME } from '../config.ts';
import type { AppWindow } from '../app-window.ts';
import { isOn } from '../offline/gate.ts';
import type { UpdateSettings } from '../../shared/updates.ts';

/** The kind of system and its version, and nothing about the person. */
function system(): string | null {
  const os =
    process.platform === 'darwin'
      ? 'macOS'
      : process.platform === 'win32'
        ? 'Windows'
        : process.platform === 'linux'
          ? 'Linux'
          : null;
  if (!os) return null;
  const release = process.getSystemVersion?.();
  const version = release?.match(/^\d+(?:\.\d+){1,3}(?=-|$)/u)?.[0];
  return systemOf(`${os}${version ? ` ${version}` : ''} (${process.arch})`);
}

export const appFacts = (
  updates: UpdateSettings,
  has: {
    lumen: boolean;
    engine: boolean;
    running?: boolean;
    disabled?: boolean;
  },
  /** The apps that open here and not on the website. */
  apps: readonly AppId[],
  signedIn: boolean | null,
  isHere: boolean,
  isFolded = false
): AppFacts => {
  const version = versionOf(app.getVersion());
  const [current] = buildsHere();
  // Never borrow an older release's number or date from the news archive.
  const build = current?.version === version ? current : null;
  const { electron, chrome, chromium, node, v8 } = process.versions;
  return {
    name: PRODUCT_NAME,
    version,
    shown: version && shownVersion({ version, shown: build?.shown }),
    channel: CHANNEL,
    build: buildNumber(build?.number),
    commit: revision(SOURCE.commit),
    time: buildTime(build?.at),
    runtime: {
      electron: versionOf(electron),
      chrome: versionOf(chrome),
      chromium: versionOf(chromium),
      node: versionOf(node),
      v8: v8Of(v8),
    },
    system: system(),
    updates,
    hasLumen: has.lumen,
    hasEngine: has.engine,
    engineDisabled: has.disabled === true,
    engineRunning: has.engine && has.running === true,
    models: has.engine,
    signedIn,
    isHere,
    isOffline: isOn(),
    isFolded,
    apps,
  };
};

/** The same, with what the window that is open knows. */
export const windowFacts = (
  window: Pick<AppWindow, 'apps' | 'sidebar'> | null,
  updates: UpdateSettings,
  has: Parameters<typeof appFacts>[1]
): AppFacts =>
  appFacts(
    updates,
    has,
    window?.apps.own() ?? [],
    window?.apps.isSignedIn() ?? null,
    window?.apps.isHere() ?? false,
    window?.sidebar.isFolded ?? false
  );
