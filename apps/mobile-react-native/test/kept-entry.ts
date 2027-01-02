import type { PhoneEntry } from '../src/data/kept-adds';

/** The phone's encrypted entry, which outlives the app. */
export class FakeEntry implements PhoneEntry {
  value: string | null = null;
  /** Fails like a locked phone or a full disk. */
  broken = false;
  /** Fails only while something is read. */
  unreadable = false;

  async get() {
    this.check();
    if (this.unreadable) throw new Error('storage');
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

/** What the phone has for the one account that it keeps something for. */
export const partOf = (value: string | null) =>
  Object.values<any>(JSON.parse(value ?? '').accounts)[0];
