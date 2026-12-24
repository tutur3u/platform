import type { Database } from 'bun:sqlite';
import { readSetting } from '../db/store';

const KEY = 'projects.samples';

/** `unfinished` from the moment the project exists until its files are in it. */
export interface SampleMark { pack: string; unfinished?: true }

/** Which projects hold a pack, by the ID of the project. */
export function sampleProjects(db: Database): Record<string, SampleMark> {
  try {
    const saved: unknown = JSON.parse(readSetting(db, KEY) ?? '{}');
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {};
    return Object.fromEntries(Object.entries(saved).flatMap(([id, mark]) =>
      typeof mark?.pack === 'string' ? [[id, { pack: mark.pack, ...(mark.unfinished === true && { unfinished: true as const }) }]] : []));
  } catch {
    return {};
  }
}

/** `kept` are the projects that are listed or can still come back. What is noted about others goes. */
export function markSample(db: Database, project: string, mark: SampleMark, kept: ReadonlySet<string>) {
  const before = Object.entries(sampleProjects(db)).filter(([id]) => kept.has(id));
  db.query('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(`setting.${KEY}`, JSON.stringify({ ...Object.fromEntries(before), [project]: mark }));
}
