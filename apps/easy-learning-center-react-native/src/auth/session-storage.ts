import type { SupportedStorage } from '@supabase/auth-js';

/**
 * Device storage that can let go of the session before the server confirms a
 * sign-out. The auth client needs a stored session to revoke it, and may save
 * a refreshed one first, so both stay in memory until the sign-out ends.
 */
export class SessionStorage implements SupportedStorage {
  /** Stands in for the device while a sign-out is in progress. */
  private memory: Map<string, string> | null = null;

  constructor(private readonly device: SupportedStorage) {}

  async getItem(key: string): Promise<string | null> {
    if (this.memory) return this.memory.get(key) ?? null;
    return this.device.getItem(key);
  }

  async setItem(key: string, value: string): Promise<void> {
    if (this.memory) this.memory.set(key, value);
    else await this.device.setItem(key, value);
  }

  async removeItem(key: string): Promise<void> {
    if (this.memory) this.memory.delete(key);
    else await this.device.removeItem(key);
  }

  /** Moves the entry off the device; `finishForgetting` retries a failure. */
  async forget(key: string): Promise<void> {
    const memory = new Map<string, string>();
    this.memory = memory;
    const value = await this.device.getItem(key);
    // A refresh that ended during the read saved a newer session.
    if (value && !memory.has(key)) memory.set(key, value);
    await Promise.resolve(this.device.removeItem(key)).catch(() => undefined);
  }

  /** Drops the copy in memory and uses the device again. */
  async finishForgetting(key: string): Promise<void> {
    this.memory = null;
    await this.device.removeItem(key);
  }
}
