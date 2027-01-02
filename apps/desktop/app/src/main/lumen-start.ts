import { endsQuietly } from './closing.ts';
import { recoveryWindow } from './lumen/recovery-window.ts';
import { signedIdentity } from './engine/identity.ts';
import { run } from './this-mac/gate.ts';
import { systemPreferences } from 'electron';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { app, dialog, powerMonitor } from 'electron';
import type { AppWindow } from './app-window.ts';
import { BUILT } from '../shared/news/built.ts';
import { authorizeBuild } from './engine/verified-launch.ts';
import { BUNDLE_ID, LUMEN_OFFLINE } from './config.ts';
import { appLanguage } from './language.ts';
import { mustUnlockFirst } from './lock/ask-first.ts';
import { whileOpen } from './lock/state.ts';
import { createLumenService, type LumenService } from './lumen/service.ts';
import { isOn, isQuiet } from './offline/gate.ts';
import type { Refusal } from './this-mac/gate.ts';

/** Longer than Lumen may take, so a fault in it can't keep the app open. */
const LUMEN_LIMIT_MS = 7_000;

/** The first button goes back, also with Return and Escape. */
export const STAY = { type: 'question', defaultId: 0, cancelId: 0 } as const;

/** This app's own, never that of a separate Lumen. */
export const lumenFolder = () => join(app.getPath('userData'), 'Lumen');

export function prepareLumen(
  current: () => AppWindow | null,
  refused: () => Promise<Refusal | null>
): LumenService | null {
  const { isPackaged } = app;
  // Beside the archive, or in the folder the packager takes it from.
  const folder = isPackaged
    ? join(dirname(app.getAppPath()), 'lumen')
    : join(app.getAppPath(), 'engine');
  const program = process.platform === 'win32' ? 'lumen.exe' : 'lumen';
  const engine = join(folder, program);
  if (!isPackaged && !existsSync(engine)) return null;
  const made = createLumenService({
    disabled: () =>
      process.platform === 'darwin' &&
      systemPreferences.getUserDefault('DisableLocalEngine', 'boolean'),
    // The engine is a process of its own, and has no such mode yet.
    isQuiet: isOn,
    mayStart: () => !isQuiet(),
    nativeChatOnly: true,
    notifyRecovery: recoveryWindow(() => current()?.window, appLanguage),
    ...(isPackaged
      ? {
          signedIdentity: () => signedIdentity(engine, run),
          async verifier(digest: string) {
            const hash = await run('/usr/bin/plutil', [
              '-extract',
              'TuturuuuEngineCDHash',
              'raw',
              '-o',
              '-',
              join(folder, '../../Info.plist'),
            ]);
            return authorizeBuild(
              BUNDLE_ID,
              BUILT[0]?.number,
              digest,
              hash.trim(),
              run
            );
          },
        }
      : {}),
    folder: lumenFolder(),
    engine,
    get language() {
      return appLanguage();
    },
    idleSeconds: () => powerMonitor.getSystemIdleTime(),
    report: (reason, ms) => console.info('[chat-close]', reason, ms),
    keychain: isPackaged,
    offline: LUMEN_OFFLINE,
    refused: async () => (isPackaged ? refused() : null),
    // Without a window nobody can answer, so the first button counts.
    async ask(question) {
      const window = current()?.window;
      if (!window || mustUnlockFirst(window)) return 0;
      return whileOpen(async (signal) => {
        const box = { ...STAY, ...question, signal };
        return (await dialog.showMessageBox(window, box)).response;
      }, 0);
    },
  });
  let gone = false;
  app.on('will-quit', (event) => {
    // Also without a window: whatever fails from here on only ends the app.
    endsQuietly();
    if (gone) return;
    event.preventDefault();
    const late = new Promise((resolve) => setTimeout(resolve, LUMEN_LIMIT_MS));
    void Promise.race([made.close(), late])
      .catch(() => {})
      .then(() => {
        gone = true;
        // With Lumen closed already, Electron is still calling the first quit
        // off here, and would ignore this one.
        setImmediate(() => app.quit());
      });
  });
  return made;
}
