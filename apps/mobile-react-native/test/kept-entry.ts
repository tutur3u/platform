import type { PhoneEntry } from '../src/data/kept-adds';

/** The phone's encrypted entry, which outlives the app. */
export class FakeEntry implements PhoneEntry {
  value: string | null = null;
  /** Fails like a locked phone or a full disk. */
  broken = false;

  async get() {
    this.check();
    return this.value;
  }

  async set(value: string) {
    this.check();
    this.value = value;
  }

  async remove() {
    this.check();
    this.value = null;
  }

  private check() {
    if (this.broken) throw new Error('storage');
  }
}
