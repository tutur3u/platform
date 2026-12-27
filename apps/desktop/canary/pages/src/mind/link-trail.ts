import type { Database } from 'bun:sqlite';

/** A row of record_relationships. `hidden`: one of its records is deleted, so nobody sees it. */
export type LinkRow = { id: string; source_id: string; target_id: string; label: string; status: string; created_at: number; updated_at: number; hidden: number };
/** What became of a link Lumen made. */
export type Trail = {
  source: string; target: string; label: string;
  /** The row between the two records as they are now. */
  shown: LinkRow | null;
  /** Its active rows that moves left out of sight and that can go with it, those still as Lumen made them and those with the name shown. */
  hidden: { lumens: LinkRow[]; named: LinkRow[] };
  /** Whether the person changed it anywhere. */
  theirs: boolean;
};

const LINK = `SELECT id, source_id, target_id, label, status, created_at, updated_at,
  EXISTS (SELECT 1 FROM records WHERE id IN (source_id, target_id) AND deleted = 1) AS hidden FROM record_relationships WHERE`;
const LUMENS = "origin = 'suggestion' AND origin_ref = 'autopilot'";
/** From the deletion of a record to the record that took its place, see tookPlace in convert.ts. */
const PLACE = 'JOIN record_versions p ON p.id = v.base_version AND p.record_id != v.record_id';

/**
 * Follows links Lumen made through every move of their records. A move leaves the old row behind and makes a copy, and
 * taking a move back can do the same, so one link can have several rows.
 *
 * The rule: a link is Lumen's only if every row of it is still as Lumen made it, active, never changed and with the same
 * name. One row that differs, wherever it is, makes the link the person's.
 *
 * One instance is for one answer. What has to be read as a whole is read once.
 */
export class LinkTrail {
  private made: Set<unknown> | undefined;
  private back: Map<string, string[]> | undefined;

  constructor(private readonly db: Database) {}

  follow(id: string, source: string, target: string): Trail | null {
    const made = this.db.query(`${LINK} id = ?`).get(id) as LinkRow | null;
    if (!made) return null;
    const lumens = (row: LinkRow) => row.status === 'active' && row.updated_at === row.created_at && row.label === made.label;
    const [from, to] = [this.family(source), this.family(target)];
    const [a, b] = [this.now(source), this.now(target)];
    const rows = from.length + to.length === 2 ? [made] : this.db.query(`${LINK} source_id IN (SELECT value FROM json_each(?1))
      AND target_id IN (SELECT value FROM json_each(?2)) AND ${LUMENS} ORDER BY created_at, rowid`).all(JSON.stringify(from), JSON.stringify(to)) as LinkRow[];
    // Lumen can link the same two again later. What was copied from then on belongs to that link.
    const at = rows.findIndex((row) => row.id === id);
    const later = rows.slice(at + 1);
    const next = later.findIndex((row) => this.linked(row.id));
    const own = [made, ...(next < 0 ? later : later.slice(0, next))];
    const here = own.filter((row) => row.source_id === a && row.target_id === b);
    const best = (list: LinkRow[]) => list.find((row) => row.status === 'active') ?? list[0];
    // A renamed link can stand beside Lumen's. The line stays with the one Lumen made.
    const shown = best(here.filter((row) => row.label === made.label)) ?? best(here) ?? null;
    const earlier = rows.slice(0, Math.max(at, 0)).filter((row) => row.status === 'active');
    // With two links of the same records, a later move copies the rows out of sight of both. Nothing tells them apart, so they stay.
    const alone = !rows.some((row) => row.id !== id && this.linked(row.id));
    const hidden = own.filter((row) => alone && row.hidden && row !== shown && row.status === 'active');
    return {
      source: a, target: b, shown, label: (shown ?? made).label, theirs: ![...earlier, ...own].every(lumens),
      hidden: { lumens: hidden.filter(lumens), named: hidden.filter((row) => row.label === shown?.label) },
    };
  }

  /** Whether this record was moved, or may have been: then its links have to be followed. */
  moved(id: string) { return this.before().has(id) || Boolean(this.db.query('SELECT 1 FROM record_versions WHERE record_id = ? AND deleted = 1 LIMIT 1').get(id)); }

  /** The record that stands where this one stood, or this one. */
  private now(id: string) {
    const next = this.db.query(`SELECT p.record_id AS id FROM records r
      JOIN record_versions v ON v.id = (SELECT max(id) FROM record_versions WHERE record_id = r.id) AND v.deleted = 1 ${PLACE} WHERE r.id = ? AND r.deleted = 1`);
    const seen = [id];
    for (;;) {
      const found = next.get(seen.at(-1)!) as { id: string } | null;
      if (!found || seen.includes(found.id)) return seen.at(-1)!;
      seen.push(found.id);
    }
  }

  /** Every record this one was or became by moves, also by those taken back. */
  private family(id: string) {
    const out = this.db.query(`SELECT DISTINCT p.record_id AS id FROM record_versions v ${PLACE} WHERE v.record_id = ? AND v.deleted = 1`);
    const ids = [id];
    for (const at of ids) {
      const next = (out.all(at) as { id: string }[]).map((row) => row.id);
      for (const other of [...next, ...(this.before().get(at) ?? [])]) if (!ids.includes(other)) ids.push(other);
    }
    return ids;
  }

  /** Whether a link has an event of its own. */
  private linked(id: string) {
    this.made ??= new Set(this.db.query("SELECT relationship_id FROM mind_events WHERE kind = 'linked' AND relationship_id IS NOT NULL").values().flat());
    return this.made.has(id);
  }

  /** Deleted records by the one that took their place. The clean-up of old versions leaves only this way round. */
  private before() {
    if (this.back) return this.back;
    this.back = new Map();
    for (const [old, at] of this.db.query(`SELECT r.id, p.record_id FROM (SELECT source_id AS id FROM record_relationships WHERE ${LUMENS}
        UNION SELECT target_id FROM record_relationships WHERE ${LUMENS}) l JOIN records r ON r.id = l.id AND r.deleted = 1
      JOIN record_versions v ON v.id = (SELECT max(id) FROM record_versions WHERE record_id = r.id) AND v.deleted = 1 ${PLACE}`).values() as [string, string][]) {
      this.back.set(at, [...(this.back.get(at) ?? []), old]);
    }
    return this.back;
  }
}
