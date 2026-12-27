import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { AppId } from '../../shared/apps/list.ts';
import {
  move,
  type Pins,
  pin,
  readPins,
  type Side,
  savedPins,
} from '../../shared/apps/pins.ts';

/** Remembers the bar on this Mac. The file holds the names of apps only. */
export class PinFile {
  readonly #path: string;
  #pins: Pins;

  /** The bar shows it, and the Apps page. */
  changed: () => void;

  constructor(path: string, changed: () => void = () => {}) {
    this.#path = path;
    this.changed = changed;
    let saved: unknown;
    try {
      saved = JSON.parse(readFileSync(path, 'utf8'));
    } catch {
      // The first start, or a damaged file: the bar starts as it first was.
    }
    this.#pins = readPins(saved);
  }

  get all(): Pins {
    return this.#pins;
  }

  list(side: Side): readonly AppId[] {
    return this.#pins[side];
  }

  pin(side: Side, app: AppId, on: boolean): void {
    this.#keep(pin(this.#pins, side, app, on));
  }

  move(side: Side, app: AppId, place: number): void {
    this.#keep(move(this.#pins, side, app, place));
  }

  #keep(pins: Pins): void {
    const text = savedPins(pins);
    if (text === savedPins(this.#pins)) return;
    this.#pins = pins;
    try {
      // Written beside it first, so a crash cannot leave half a file.
      const next = `${this.#path}.new`;
      writeFileSync(next, text, { mode: 0o600 });
      renameSync(next, this.#path);
    } catch {
      console.warn('[apps] The order of the bar could not be saved');
    }
    this.changed();
  }
}
