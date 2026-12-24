import { statfs } from 'node:fs/promises';
import type { ChatFiles } from '../chat-files/service';
import { taken } from '../chat-files/types';
import type { Store } from '../db/store';
import { LumenError } from '../errors';
import { skipped } from '../mind/files';
import type { FolderCopy } from './keep-types';
import type { SourceFiles } from './source-file';

/** Left free on the disk, whatever is copied. */
export const SPARE = 1_000_000_000;

const freeAt = async (home: string) => {
  const disk = await statfs(home).catch(() => undefined);
  return disk && disk.bavail * disk.bsize;
};

/**
 * Copies the originals of a whole folder or zip into Lumen, one file after the other. Every file goes the way of a single
 * one: from its record, through the same checks. What was copied stays when it is stopped, and the next time goes on there.
 */
export class KeepFolder {
  private run?: { source: string; stop: AbortController; done: number; of: number };
  private readonly ended = new Map<string, FolderCopy['ended']>();
  constructor(private readonly store: Store, private readonly files: Pick<SourceFiles, 'read'>, private readonly originals: Pick<ChatFiles, 'keep'>,
    private readonly home: string, private readonly free: (home: string) => Promise<number | undefined> = freeAt) {}

  get busy() { return this.run !== undefined; }

  private missing(source: string) {
    const known = this.store.db.query("SELECT 1 FROM mind_sources WHERE id = ? AND kind IN ('folder', 'zip')").get(source);
    if (!known) throw new LumenError('not_found', 404);
    const rows = this.store.db.query(`SELECT f.record_id AS record, f.path, max(f.size) AS size FROM mind_files f
      JOIN records r ON r.id = f.record_id JOIN collections c ON c.id = r.collection_id
      WHERE f.source_id = ? AND f.state = 'done' AND r.deleted = 0 AND c.deleted = 0
        AND NOT EXISTS (SELECT 1 FROM record_versions v JOIN raw_inputs i ON i.id = v.raw_id WHERE v.record_id = r.id)
      GROUP BY f.record_id ORDER BY f.path`).all(source) as { record: string; path: string; size: number }[];
    // A name that may mean keys or passwords stays closed for a copy too.
    return rows.filter(({ path, size }) => taken(path, size) && !skipped(path));
  }

  async about(source: string): Promise<FolderCopy> {
    const rows = this.missing(source);
    const bytes = rows.reduce((sum, { size }) => sum + size, 0);
    const free = await this.free(this.home);
    const { run } = this;
    const ended = this.ended.get(source);
    return {
      files: rows.length, bytes, fits: free === undefined || bytes + SPARE <= free, busy: Boolean(run && run.source !== source),
      ...(free !== undefined && { free }), ...(run?.source === source && { running: { done: run.done, of: run.of } }), ...(ended && { ended }),
    };
  }

  async start(source: string): Promise<FolderCopy> {
    const about = await this.about(source);
    if (this.run) { if (this.run.source === source) return about; throw new LumenError('keep_busy', 409); }
    if (!about.fits) throw new LumenError('keep_full', 507);
    const rows = this.missing(source);
    if (rows.length) {
      this.ended.delete(source);
      this.run = { source, stop: new AbortController(), done: 0, of: rows.length };
      void this.copy(this.run, rows);
    }
    return this.about(source);
  }

  private async copy(run: NonNullable<KeepFolder['run']>, rows: { record: string; size: number }[]) {
    let [kept, failed] = [0, 0];
    let why: NonNullable<FolderCopy['ended']>['why'];
    try {
      for (const { record, size } of rows) {
        if (run.stop.signal.aborted) break;
        // Something else can fill the disk meanwhile.
        const free = await this.free(this.home);
        if (free !== undefined && size + SPARE > free) { why = 'full'; break; }
        try {
          const { name, bytes } = await this.files.read(record);
          await this.originals.keep(record, name, bytes, run.stop.signal);
          kept += 1;
        } catch (error) {
          if (run.stop.signal.aborted) break;
          if ((error as NodeJS.ErrnoException | null)?.code === 'ENOSPC') { why = 'full'; break; }
          failed += 1;
        }
        run.done += 1;
      }
    } finally {
      if (run.stop.signal.aborted) why = 'stopped';
      this.ended.set(run.source, { kept, failed, ...(why && { why }) });
      if (this.run === run) this.run = undefined;
    }
  }

  stop(source: string) { if (this.run?.source === source) this.run.stop.abort(); }
  close() { this.run?.stop.abort(); }
}
