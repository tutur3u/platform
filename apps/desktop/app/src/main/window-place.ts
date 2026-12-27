import { randomUUID } from 'node:crypto';
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import type { BaseWindow, Rectangle } from 'electron';

/** How the window opens. A person chooses it in Lumen's settings. */
export const OPENINGS = [
  'last',
  'normal',
  'maximized',
  'fullscreen',
  'minimized',
] as const;
export type Opening = (typeof OPENINGS)[number];

type Kept = {
  open: Opening;
  /** The normal size, which a larger form goes back to. */
  bounds: Rectangle | null;
  maximized: boolean;
  fullscreen: boolean;
};

const SMALLEST = 200;
const SETTLED_MS = 1_000;
const isOpening = (value: unknown): value is Opening =>
  OPENINGS.some((known) => known === value);

/** What was kept from before. Anything damaged counts as never kept. */
export function readPlace(file: string): Kept {
  let found: Partial<Record<keyof Kept, unknown>> | null = null;
  try {
    found = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    // The first time there is none.
  }
  const { x, y, width, height } = (found?.bounds ?? {}) as Partial<Rectangle>;
  const isWhole = [x, y, width, height].every(
    (value) => Number.isSafeInteger(value) && Math.abs(Number(value)) <= 100_000
  );
  const bounds = { x, y, width, height } as Rectangle;
  const isUsable =
    isWhole && bounds.width >= SMALLEST && bounds.height >= SMALLEST;
  return {
    open: isOpening(found?.open) ? found.open : 'last',
    bounds: isUsable ? bounds : null,
    maximized: found?.maximized === true,
    fullscreen: found?.fullscreen === true,
  };
}

/** On the screen that held most of the window, with all of it visible. */
export function fitPlace(
  bounds: Rectangle,
  screens: readonly Rectangle[]
): Rectangle | null {
  // Without a screen macOS can report one of size 0.
  const areas = screens.filter(({ width, height }) => width > 0 && height > 0);
  const [main] = areas;
  if (!main) return null;
  const across = (from: number, length: number, start: number, size: number) =>
    Math.max(0, Math.min(from + length, start + size) - Math.max(from, start));
  const shared = (area: Rectangle) =>
    across(bounds.x, bounds.width, area.x, area.width) *
    across(bounds.y, bounds.height, area.y, area.height);
  const area = areas.reduce((best, next) =>
    shared(next) > shared(best) ? next : best
  );
  const width = Math.min(bounds.width, area.width);
  const height = Math.min(bounds.height, area.height);
  // Its screen is gone, so its old place says nothing.
  if (!shared(area))
    return {
      x: area.x + Math.round((area.width - width) / 2),
      y: area.y + Math.round((area.height - height) / 2),
      width,
      height,
    };
  const within = (from: number, start: number, room: number) =>
    Math.min(Math.max(from, start), start + room);
  return {
    x: within(bounds.x, area.x, area.width - width),
    y: within(bounds.y, area.y, area.height - height),
    width,
    height,
  };
}

/** Keeps size, place and form of the window in a small file. */
export class WindowPlace {
  readonly #file: string;
  readonly #screens: () => Rectangle[];
  #kept: Kept;
  #written: string;
  #window: BaseWindow | null = null;
  #timer: NodeJS.Timeout | undefined;

  /** `screens` starts with the main one. */
  constructor(file: string, screens: () => Rectangle[]) {
    this.#file = file;
    this.#screens = screens;
    this.#kept = readPlace(file);
    this.#written = JSON.stringify(this.#kept);
  }

  /** Puts a new window where the person wants it, and follows it from then on. */
  take(window: BaseWindow): void {
    const { open, bounds, maximized, fullscreen } = this.#kept;
    const place = bounds && fitPlace(bounds, this.#screens());
    if (place) window.setBounds(place);
    // One that opens minimized takes its last form when it comes forward.
    const isLast = open === 'last' || open === 'minimized';
    const form = () => {
      if (isLast ? maximized : open === 'maximized') window.maximize();
      if (isLast ? fullscreen : open === 'fullscreen')
        window.setFullScreen(true);
    };
    if (open === 'minimized') {
      window.once('restore', form);
      window.minimize();
    } else form();
    this.#window = window;
    // Changing the form passes through many sizes. Only the last one counts.
    const later = () => {
      clearTimeout(this.#timer);
      this.#timer = setTimeout(() => this.#save(), SETTLED_MS);
      this.#timer.unref();
    };
    window.on('resize', later);
    window.on('move', later);
    window.on('maximize', later);
    window.on('unmaximize', later);
    window.on('enter-full-screen', later);
    window.on('leave-full-screen', later);
    window.on('restore', later);
    window.on('close', () => this.#save());
    window.on('closed', () => {
      clearTimeout(this.#timer);
      this.#window = null;
    });
  }

  /** With a value, keeps it. Throws if it is none, or can't be kept. */
  opening(value?: unknown): Opening {
    if (value === undefined) return this.#kept.open;
    if (!isOpening(value)) throw new Error('Invalid preference');
    this.#look();
    this.#write({ ...this.#kept, open: value });
    return value;
  }

  #look(): void {
    const window = this.#window;
    // Out of sight it keeps the form it had before.
    if (!window || window.isDestroyed() || window.isMinimized()) return;
    const fullscreen = window.isFullScreen();
    if (fullscreen) {
      this.#kept = { ...this.#kept, fullscreen };
      return;
    }
    const maximized = window.isMaximized();
    const bounds = maximized ? this.#kept.bounds : window.getBounds();
    this.#kept = { ...this.#kept, fullscreen, maximized, bounds };
  }

  #save(): void {
    clearTimeout(this.#timer);
    try {
      this.#look();
      this.#write(this.#kept);
    } catch {
      console.warn('[window] Its place could not be kept');
    }
  }

  #write(next: Kept): void {
    const text = JSON.stringify(next);
    if (text !== this.#written) {
      const fresh = `${this.#file}.${randomUUID()}.new`;
      try {
        writeFileSync(fresh, text, { mode: 0o600, flag: 'wx' });
        renameSync(fresh, this.#file);
      } catch (error) {
        rmSync(fresh, { force: true });
        throw error;
      }
    }
    this.#written = text;
    this.#kept = next;
  }
}

export function openPlace(
  file: string,
  screen: Pick<Electron.Screen, 'getPrimaryDisplay' | 'getAllDisplays'>
): WindowPlace {
  return new WindowPlace(file, () => {
    const main = screen.getPrimaryDisplay();
    const others = screen.getAllDisplays().filter(({ id }) => id !== main.id);
    return [main, ...others].map(({ workArea }) => workArea);
  });
}
