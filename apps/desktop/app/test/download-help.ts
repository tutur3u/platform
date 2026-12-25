import { EventEmitter } from 'node:events';
import fs, { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import type { DownloadItem } from 'electron';

/** A download of Electron, which writes where it was told to. */
export class FakeDownload extends EventEmitter {
  path = '';
  state = 'progressing';
  stopped = false;
  readonly url: string;
  constructor(url = 'blob:https://tuturuuu.com/1') {
    super();
    this.url = url;
  }
  event = {
    preventDefault: () => {
      this.stopped = true;
    },
  };
  item = this as unknown as DownloadItem;
  getURL = () => this.url;
  getFilename = () => 'report.csv';
  getState = () => this.state;
  setSavePath(path: string) {
    this.path = path;
  }
  finish() {
    writeFileSync(this.path, 'new');
    this.#end('completed');
  }
  cancel() {
    this.#end('cancelled');
  }
  fail() {
    this.#end('interrupted');
  }
  resumable = false;
  canResume = () => this.resumable;
  /** The connection is gone. Chromium may try again `byItself`. */
  drop(byItself = false) {
    this.resumable = !byItself;
    this.emit('updated', {}, 'interrupted');
  }
  #end(state: string) {
    this.state = state;
    this.emit('done', {}, state);
  }
}

/** Waits until the private folders of all downloads are gone. */
export async function allGone(folder: string): Promise<void> {
  // The copy to another disk starts programs of macOS, which can take seconds.
  const last = Date.now() + 10_000;
  while (Date.now() < last) {
    const held = join(folder, 'Unsaved downloads');
    if (!existsSync(held) || !readdirSync(held).length) return;
    await sleep(5);
  }
  throw new Error('A private folder stayed');
}

/** The app's code sees the stand-ins of `t.mock` for built-in modules too. */
export function standIn(t: TestContext): void {
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
}

/** Another disk takes a file only as a copy, which then gets its name there. */
export function anotherDisk(t: TestContext) {
  const { linkSync, renameSync } = fs;
  const refuse = (from: string) => {
    if (!from.endsWith('.partial'))
      throw Object.assign(new Error('Another disk'), { code: 'EXDEV' });
  };
  t.mock.method(fs, 'linkSync', (from: string, to: string) => {
    refuse(from);
    linkSync(from, to);
  });
  const moves = t.mock.method(fs, 'renameSync', (from: string, to: string) => {
    refuse(from);
    renameSync(from, to);
  });
  standIn(t);
  return moves.mock;
}
