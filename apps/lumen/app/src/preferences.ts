import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LumenError } from './errors';
import { isPreference, MAX_CHANGES, projectOf } from './preference-key';

const MAX_TOTAL = 900 * 1024;
const projectsIn = (values: Record<string, unknown>) => [...new Set(Object.keys(values).flatMap((key) => projectOf(key) ?? []))];

const valid = (text: string): Record<string, string> => Object.fromEntries(
  Object.entries(JSON.parse(text) as Record<string, unknown>).filter((row): row is [string, string] => isPreference(row[0], row[1])));

/**
 * Looks, layouts and defaults, kept next to the data. The page's own storage can disappear with a
 * restart, an update or a new port; this file moves with the data, its backups and an undone update.
 */
export class Preferences {
  private readonly file: string;
  private values?: Record<string, string>;

  constructor(home: string) {
    this.file = join(home, 'preferences.json');
  }

  read(): Record<string, string> {
    if (this.values) return this.values;
    let text: string;
    try {
      text = readFileSync(this.file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      return (this.values = {});
    }
    try {
      this.values = valid(text);
    } catch {
      // Kept for a look by hand. Starting again is better than not starting.
      renameSync(this.file, `${this.file}.damaged`);
      this.values = {};
    }
    return this.values;
  }

  /** As the file is right now, for a write: another program may have changed it. When it cannot be read, what is known here counts. */
  private fresh(): Record<string, string> {
    const known = this.read();
    try {
      return (this.values = valid(readFileSync(this.file, 'utf8')));
    } catch {
      return known;
    }
  }

  /**
   * `goneOf` says which projects are erased for good. Their settings are left out, and the page hears of it. `skip` names
   * others to leave as they are: every window knows the first project's settings, so one cannot be refused for them.
   */
  change(input: Record<string, unknown>, goneOf: (ids: string[]) => Set<string> = () => new Set(), skip: (key: string) => boolean = () => false) {
    const changes = Object.entries(input);
    if (changes.length > MAX_CHANGES) throw new LumenError('limit_reached');
    for (const [key, value] of changes) {
      if (!isPreference(key, value)) throw new LumenError('invalid_request');
    }
    const gone = goneOf(projectsIn(input));
    const taken = changes.filter(([key]) => !gone.has(projectOf(key) ?? '') && !skip(key));
    if (taken.length) this.write({ ...this.fresh(), ...(Object.fromEntries(taken) as Record<string, string>) });
    return { ok: true, ...(gone.size && { gone: [...gone] }) };
  }

  /** The projects that have settings here. */
  projects() {
    return projectsIn(this.read());
  }

  forgetProject(id: string) {
    this.forgetProjects(new Set([id]));
  }

  forgetProjects(ids: Set<string>) {
    const values = Object.entries(this.fresh());
    const kept = values.filter(([key]) => !ids.has(projectOf(key) ?? ''));
    if (kept.length !== values.length) this.write(Object.fromEntries(kept));
  }

  private write(values: Record<string, string>) {
    const text = JSON.stringify(values, null, 2);
    if (text.length > MAX_TOTAL) throw new LumenError('limit_reached');
    const next = `${this.file}.${process.pid}.tmp`;
    try {
      writeFileSync(next, text, { mode: 0o600, flush: true });
      renameSync(next, this.file);
    } catch (error) {
      rmSync(next, { force: true });
      throw error;
    }
    this.values = values;
  }
}
