import { isRecord, type JsonRecord } from '../logic/shared/json';
import { parseBody } from './calendar-api';
import type { PhoneEntry } from './kept-adds';

const VERSION = 2;

/**
 * One encrypted entry of the phone, with a part for each account. What an
 * account left unsent waits in its part until that account signs in again, and
 * no other account reads, changes or deletes it. The caller runs the steps one
 * after the other.
 */
export class KeptAccounts {
  constructor(private readonly entry: PhoneEntry) {}

  /** Null when nothing is kept for `userId`. */
  async read(userId: string): Promise<JsonRecord | null> {
    const own = new Map(Object.entries(await this.all())).get(userId);
    return isRecord(own) ? own : null;
  }

  /** Replaces the part of `userId`. Null deletes it. */
  async write(userId: string, own: JsonRecord | null): Promise<void> {
    const { [userId]: _old, ...others } = await this.all();
    const accounts = own ? { ...others, [userId]: own } : others;
    if (Object.keys(accounts).length > 0) {
      return this.entry.set(JSON.stringify({ version: VERSION, accounts }));
    }
    // An entry that cannot be deleted can often still be overwritten.
    await this.entry.remove().catch(() => this.entry.set('{}'));
  }

  readonly owners = async (): Promise<readonly string[]> =>
    Object.keys(await this.all());

  private async all(): Promise<JsonRecord> {
    const value = parseBody((await this.entry.get()) ?? '');
    if (value?.version === VERSION && isRecord(value.accounts)) {
      return value.accounts;
    }
    // Version 1 had room for one account alone.
    if (value?.version === 1 && typeof value.userId === 'string') {
      const { version: _version, userId, ...own } = value;
      return { [String(userId)]: own };
    }
    return {};
  }
}
