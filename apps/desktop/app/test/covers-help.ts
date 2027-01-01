import type { TestContext } from 'node:test';
import type { PinFile } from '../src/main/apps/pin-file.ts';
import type { Lumen } from '../src/main/covers.ts';
import type { OwnPages } from '../src/main/pages/own-pages.ts';
import type { FirstStart } from '../src/main/this-mac/first-start.ts';
import { WebContentsView } from './fake-electron.ts';
import { at, openWindow } from './window-help.ts';

/** Lumen, or the app's own pages: the window must treat both the same. */
export class FakeCover {
  view: WebContentsView | null = null;
  state: Lumen['state'] = 'closed';
  error = null;
  busy = false;
  isDrawn: boolean | undefined;
  asked = 0;
  focused = 0;
  stays = false;
  colour = '';
  item: string | undefined;
  places: string[] = [];
  older = 0;
  constructor(item?: string) {
    this.item = item;
  }
  async open() {
    this.state = 'open';
    this.view ??= new WebContentsView({
      webPreferences: { partition: this.item ?? 'lumen' },
    });
  }
  async mayClose() {
    this.asked += 1;
    await null;
    return !this.stays;
  }
  async close() {
    this.view = null;
    this.state = 'closed';
  }
  focus() {
    this.focused += 1;
  }
  setColour(colour: string) {
    this.colour = colour;
  }
  has = (app: string): boolean => ['forms', 'tasks', 'tools'].includes(app);
  go(place: string) {
    this.places.push(place);
    this.item = place.split('/')[1];
  }
  back() {
    this.older -= 1;
    return this.older >= 0;
  }
  /** False: something that was typed could not be saved. */
  saves = true;
  saved = 0;
  async save() {
    this.saved += 1;
    return this.saves;
  }
  told = 0;
  changed() {
    this.told += 1;
  }
}

export async function withBoth(
  t: TestContext,
  person: string | null = 'anna',
  firstStart?: FirstStart,
  pins?: PinFile
) {
  const lumen = new FakeCover();
  const pages = new FakeCover('apps');
  const opened = await openWindow(
    t,
    person && at('/personal'),
    undefined,
    person,
    undefined,
    lumen as unknown as Lumen,
    firstStart,
    pages as unknown as OwnPages,
    pins
  );
  const top = () => opened.stage().children.at(-1) as unknown;
  const holds = (cover: FakeCover) =>
    opened.stage().children.some((child) => child === (cover.view as object));
  return { ...opened, lumen, pages, top, holds };
}
