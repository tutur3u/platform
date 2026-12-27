import { mayLoadAhead } from '../src/main/app-place.ts';
import type { Identity } from '../src/main/identity.ts';
import { type AppPage, KeptApps } from '../src/main/kept-apps.ts';

export const MAX_OPEN_APPS = 4;

export const at = (path: string) => `https://tuturuuu.com${path}`;
export const launch = (path: string) => at(`${path}?source=sidebar-apps`);
export const anna: Identity = { person: 'anna', session: '1/aal1' };
export const ben: Identity = { person: 'ben', session: '2/aal1' };

export class FakePage implements AppPage {
  loads: string[] = [];
  reloads = 0;
  settled = true;
  closed = false;
  unsaved = false;
  hidden = false;
  #loaded = () => {};
  look: object | null = {};
  onClosed = (_page: FakePage) => {};
  #url = '';
  #draw = () => {};
  readonly #drawn = new Promise<void>((resolve) => {
    this.#draw = resolve;
  });
  url = () => this.#url;
  isSettled = () => this.settled;
  load(url: string) {
    this.settled = true;
    this.loads.push(url);
    this.#url = url;
  }
  moveTo(url: string) {
    this.#url = url;
  }
  reload() {
    this.reloads += 1;
  }
  drawn = () => {
    this.hidden = false;
    return this.#drawn;
  };
  show() {
    this.hidden = false;
  }
  loadHidden(url: string) {
    this.hidden = true;
    this.load(url);
    return new Promise<void>((resolve) => {
      this.#loaded = resolve;
    });
  }
  async finishLoading() {
    this.#loaded();
    await new Promise((resolve) => setImmediate(resolve));
  }
  picture = async () => this.look;
  close() {
    this.closed = true;
  }
  closeIfSaved() {
    if (this.unsaved) return;
    this.closed = true;
    this.onClosed(this);
  }
  async draw() {
    this.#draw();
    await new Promise((resolve) => setImmediate(resolve));
  }
}

export function setUp(
  startUrl = at('/personal'),
  ahead: string[] = [],
  roomFor = MAX_OPEN_APPS
) {
  const pages: FakePage[] = [];
  const waiting: boolean[] = [];
  const pictures: (object | null)[] = [];
  const timers = new Map<number, () => void>();
  let nextTimer = 0;
  const apps = new KeptApps({
    spareMemory: () =>
      300 * (roomFor - pages.filter(({ closed }) => !closed).length),
    ahead: () => ahead,
    mayLoadAhead: (place) => mayLoadAhead(place, true),
    onPicture: (picture) => pictures.push(picture),
    createPage: () => {
      const page = new FakePage();
      page.onClosed = (closed) => apps.closed(closed);
      pages.push(page);
      return page;
    },
    onWaiting: (value) => waiting.push(value),
    setTimer: (run) => {
      nextTimer += 1;
      timers.set(nextTimer, run);
      return nextTimer;
    },
    clearTimer: (timer) => timers.delete(timer as number),
  });
  apps.identitySettled(anna);
  apps.start(startUrl);
  const front = () => apps.active as FakePage;
  /** Clicks a link in the front page, as the window code does. */
  const click = async (url: string) => {
    const from = front();
    if (!apps.navigate(from, url)) {
      from.load(url);
      apps.arrived(from, true);
      return;
    }
    await pages.at(-1)?.draw();
  };
  const runTimers = () => {
    for (const [id, run] of [...timers]) {
      timers.delete(id);
      run();
    }
  };
  /** Lets the app tidy up or load ahead until nothing is left to do. */
  const settle = async () => {
    for (let i = 0; i < 20; i += 1) {
      runTimers();
      await new Promise((resolve) => setImmediate(resolve));
    }
  };
  return { apps, pages, waiting, pictures, front, click, runTimers, settle };
}
