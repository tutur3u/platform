import type { SupportedStorage } from '@supabase/auth-js';

/**
 * Device storage that can let go of the session before the server confirms a
 * sign-out. The auth client needs a stored session to revoke it, and may save
 * a refreshed one first, so both stay in memory until the sign-out ends.
 */
export class SessionStorage implements SupportedStorage {
  /** Stands in for the device while a sign-out is in progress. */
  private memory: Map<string, string> | null = null;
  /** The move into `memory`, which happens once for each sign-out. */
  private forgetting: Promise<void> | null = null;
  /**
   * Entries the device may still hold after they were meant to be deleted. They
   * are not read again, or the auth client's refresh timer would sign back in.
   */
  private readonly discarded = new Set<string>();

  /** Whether the device may keep this value; a refused one is dropped. */
  accepts: (value: string) => boolean = () => true;

  constructor(private readonly device: SupportedStorage) {}

  async getItem(key: string): Promise<string | null> {
    if (this.memory) return this.memory.get(key) ?? null;
    return this.discarded.has(key) ? null : this.device.getItem(key);
  }

  async setItem(key: string, value: string): Promise<void> {
    if (this.memory) {
      this.memory.set(key, value);
      return;
    }
    if (!this.accepts(value)) return;
    await this.device.setItem(key, value);
    this.discarded.delete(key);
  }

  async removeItem(key: string): Promise<void> {
    if (this.memory) this.memory.delete(key);
    // The client itself removes only a session that no longer works, so a kept
    // entry is no use later. An error here would hide that from the app.
    else await this.discard(key).catch(() => undefined);
  }

  /** Moves the entry off the device; `finishForgetting` retries a failure. */
  forget(key: string): Promise<void> {
    this.forgetting ??= this.moveToMemory(key);
    return this.forgetting;
  }

  private async moveToMemory(key: string): Promise<void> {
    const memory = new Map<string, string>();
    this.memory = memory;
    const value = this.discarded.has(key)
      ? null
      : await this.device.getItem(key);
    // A refresh that ended during the read saved a newer session.
    if (value && !memory.has(key)) memory.set(key, value);
    await Promise.resolve(this.device.removeItem(key)).catch(() => undefined);
  }

  /**
   * Drops the copy in memory and uses the device again. Rejects when the device
   * kept the entry.
   */
  async finishForgetting(key: string): Promise<void> {
    const removed = this.discard(key);
    this.memory = null;
    this.forgetting = null;
    await removed;
  }

  private async discard(key: string): Promise<void> {
    this.discarded.add(key);
    await this.device.removeItem(key);
    this.discarded.delete(key);
  }
}
