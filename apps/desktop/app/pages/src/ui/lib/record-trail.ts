import type { LinkedRecord } from '../types';

/** The records opened from one another, so there is a way back to the first. Kept in memory only. */
export class RecordTrail {
  #path: LinkedRecord[] = [];
  #coming?: { id: string; how: 'follow' | 'step' };

  /** The next record is opened from inside the one on screen. */
  follow(id: string) { this.#coming = { id, how: 'follow' }; }
  /** The next record takes the place of the one on screen: previous or next in the list. */
  step(id: string) { this.#coming = { id, how: 'step' }; }

  /** Notes the record now on screen and returns the one to go back to. */
  visit(record: LinkedRecord): LinkedRecord | undefined {
    const how = this.#coming?.id === record.id ? this.#coming.how : undefined;
    this.#coming = undefined;
    const at = this.#path.findIndex((item) => item.id === record.id);
    if (at >= 0) this.#path = this.#path.slice(0, at);
    else if (how === 'step') this.#path = this.#path.slice(0, -1);
    else if (how !== 'follow') this.#path = [];
    this.#path = [...this.#path, record];
    return this.#path.at(-2);
  }

  clear() { this.#path = []; this.#coming = undefined; }
  /** The page was left. A record on its way from here keeps the way back. */
  leave() { if (!this.#coming) this.clear(); }
}

export const recordTrail = new RecordTrail();
