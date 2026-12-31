import { app } from 'electron';

/** Electron starts the relaunch helper synchronously. Keep the current
 * process subject to the original launch checks if quitting is cancelled. */
export function restart(): void {
  const removed = new Map<string, string>();
  try {
    for (const [name, value] of Object.entries(process.env)) {
      if (value !== undefined && /^(?:NODE|ELECTRON|DYLD)_/.test(name)) {
        removed.set(name, value);
        delete process.env[name];
      }
    }
    app.relaunch({ args: [] });
  } finally {
    for (const [name, value] of removed) process.env[name] = value;
  }
  app.quit();
}
