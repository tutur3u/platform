import type { SmallFile } from '../data/small-file';
import { isRecord } from '../logic/shared/json';

/**
 * The workspace the person chose last, so that the app opens with it again. It
 * holds two IDs, for one account at a time, and is no proof of access: the app
 * opens it only when the server lists it.
 */
export class LastWorkspace {
  constructor(private readonly file: SmallFile) {}

  read(userId: string): string | null {
    const kept = this.kept();
    return kept?.userId === userId ? kept.workspaceId : null;
  }

  keep(userId: string, workspaceId: string): void {
    this.write(JSON.stringify({ userId, workspaceId }));
  }

  /** What another account chose is removed. */
  async keepOnlyFor(userId: string): Promise<void> {
    const kept = this.kept();
    if (kept && kept.userId !== userId) this.write('');
  }

  async forget(): Promise<void> {
    if (this.kept()) this.write('');
  }

  private kept(): { userId: string; workspaceId: string } | null {
    try {
      const value: unknown = JSON.parse(this.file.read() || 'null');
      if (!isRecord(value)) return null;
      const { userId, workspaceId } = value;
      return typeof userId === 'string' && typeof workspaceId === 'string'
        ? { userId, workspaceId }
        : null;
    } catch {
      return null;
    }
  }

  private write(text: string): void {
    try {
      this.file.write(text);
    } catch {
      // The app then opens with the personal workspace.
    }
  }
}
