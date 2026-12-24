import { EventEmitter } from 'node:events';
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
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
  for (let turn = 0; turn < 400; turn++) {
    const held = join(folder, 'Unsaved downloads');
    if (!existsSync(held) || !readdirSync(held).length) return;
    await sleep(5);
  }
  throw new Error('A private folder stayed');
}
