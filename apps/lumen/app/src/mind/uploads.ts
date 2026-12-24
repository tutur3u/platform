import { randomUUID } from 'node:crypto';
import { appendFileSync, closeSync, existsSync, fstatSync, lstatSync, openSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { LumenError } from '../errors';
import { ensurePrivateDir } from '../paths';
import { listZip } from './files';

const UPLOAD_CHUNK = 8 * 1024 * 1024;
const UPLOAD_MAX = 2 * 1024 * 1024 * 1024;
/** How long an upload may wait for its next part before it counts as given up. */
const UNFINISHED_MS = 24 * 60 * 60_000;
const UNFINISHED = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.part$/;

/** The folder with zips that were sent to Lumen. They belong to Lumen, unlike a zip or folder connected by its path. */
export class Uploads {
  readonly folder: string;
  constructor(home: string, private readonly now: () => number) { this.folder = join(home, 'uploads'); }

  /** Receives a zip in parts, so its size is not bound by one request. `path` is there once it is whole and can be opened. */
  receive(input: { id?: string; offset: number; data: string; last: boolean }): { id: string; path?: string } {
    if (input.data.length > Math.ceil(UPLOAD_CHUNK * 4 / 3) + 8) throw new LumenError('data_size', 413);
    const id = input.id ?? randomUUID();
    ensurePrivateDir(this.folder);
    const part = join(this.folder, `${id}.part`);
    const bytes = Buffer.from(input.data, 'base64');
    // Measured and written through the same open file.
    const file = openSync(part, 'a', 0o600);
    let fits = false;
    try {
      const { size } = fstatSync(file);
      fits = size === input.offset && size + bytes.length <= UPLOAD_MAX;
      if (fits) appendFileSync(file, bytes);
    } finally { closeSync(file); }
    if (!fits) {
      rmSync(part, { force: true });
      throw new LumenError('data_size', 413);
    }
    if (!input.last) return { id };
    const path = join(this.folder, `${id}.zip`);
    renameSync(part, path);
    try { listZip(path); } catch (error) { rmSync(path, { force: true }); throw error; }
    return { id, path };
  }

  /** Removes what is left of uploads that were given up. Only Lumen writes files with these names here. */
  tidy() {
    if (!existsSync(this.folder) || !lstatSync(this.folder).isDirectory()) return;
    for (const name of readdirSync(this.folder)) {
      if (!UNFINISHED.test(name)) continue;
      const path = join(this.folder, name);
      const stats = lstatSync(path, { throwIfNoEntry: false });
      if (stats?.isFile() && this.now() - stats.mtimeMs > UNFINISHED_MS) rmSync(path, { force: true });
    }
  }
}
