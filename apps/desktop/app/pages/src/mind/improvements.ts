import { randomUUID } from 'node:crypto';
import type { RelationshipStore } from '../db/relationships';
import type { Store } from '../db/store';
import { LumenError } from '../errors';
import type { ReviewService } from '../review/service';
import { RUN_KEY as KEY, stepCost, type Timeline } from './events';
import { type LinkRow, LinkTrail } from './link-trail';
import type { Improved, ImprovedLink, ImproveSummary, ImprovementRun, LinkState } from './types';

/** A pass, or a run the person started. Its events carry this id where events of a folder carry the folder. */
export const newRun = () => `run-${randomUUID()}`;
/** The run of a search for connections, whose requests are saved one by one. */
export const searchRun = (startedAt: number) => `run-search-${startedAt}`;
/** Events from before runs were kept are shown by day. */
const RUN = /^(?:run-[\w-]{1,60}|day-\d{4}-\d{2}-\d{2})$/;
const KINDS = "('linked', 'suggested', 'compared', 'understood', 'error')";
const RUNS = 20;
const SHOWN = 20;
const MOST_FACTS = 5;

/** An error of a folder names the folder and belongs to no run. */
const EVENTS = `mind_events e WHERE e.kind IN ${KINDS} AND (e.source_id IS NULL OR e.source_id GLOB 'run-*')`;

type EventRow = { id: number; ts: number; record_id: string | null; other_id: string | null; relationship_id: string | null };

/**
 * What Lumen improved, run by run. Nothing is copied for it: titles, names and reasons are read where they live, so
 * what was deleted is not here either.
 */
export class Improvements {
  constructor(private readonly store: Store, private readonly relationships: RelationshipStore, private readonly timeline: Timeline, private readonly review: ReviewService) {}

  summary(): ImproveSummary {
    const count = { connect: 0, duplicate: 0, verify: 0 };
    for (const { kind } of this.review.report().items) count[kind] += 1;
    const facts = this.store.db.query(`SELECT s.record_id AS id, count(*) AS n FROM facts s JOIN facts f ON f.id = s.replaces AND f.state = 'current'
      JOIN records r ON r.id = s.record_id AND r.deleted = 0 JOIN collections c ON c.id = r.collection_id AND c.deleted = 0
      WHERE s.state = 'suggested' GROUP BY s.record_id ORDER BY max(s.rowid) DESC`).all() as { id: string; n: number }[];
    const inputs = (this.store.db.query(`SELECT count(*) AS n FROM raw_inputs i WHERE 'review' =
      (SELECT state FROM raw_reviews WHERE raw_id = i.id ORDER BY rowid DESC LIMIT 1)`).get() as { n: number }).n;
    return {
      waiting: { inputs, ...count, facts: facts.reduce((sum, { n }) => sum + n, 0) },
      facts: facts.slice(0, MOST_FACTS).flatMap(({ id, n }) => { const record = this.store.links.describe(id); return record ? [{ record, count: n }] : []; }),
      factRecords: facts.length,
    };
  }

  /** The latest runs that did something, newest first. `before` is the `last` of the oldest run already shown. */
  runs(before = Number.MAX_SAFE_INTEGER): { runs: ImprovementRun[]; more: boolean } {
    const rows = this.store.db.query(`
      SELECT ${KEY} AS id, min(e.ts) AS began, max(e.ts) AS ended, max(e.id) AS last FROM ${EVENTS}
      GROUP BY 1 HAVING max(e.id) < ? ORDER BY last DESC LIMIT ?`).all(before, RUNS + 1) as { id: string; began: number; ended: number; last: number }[];
    const trail = new LinkTrail(this.store.db);
    return { runs: rows.slice(0, RUNS).map((row) => ({ ...row, ...this.inside(row.id, trail) })), more: rows.length > RUNS };
  }

  private inside(id: string, trail: LinkTrail): Pick<ImprovementRun, 'steps' | 'links' | 'total' | 'undoable'> {
    const steps = this.store.db.query(`SELECT e.kind, sum(e.count) AS count, e.detail, min(e.ts) AS ts, count(*) AS requests FROM ${EVENTS} AND e.kind != 'linked' AND ${KEY} = ?
      GROUP BY e.kind, e.detail ORDER BY min(e.id)`).all(id) as { kind: ImprovementRun['steps'][number]['kind']; count: number; detail: string | null; ts: number; requests: number }[];
    const cost = stepCost(this.store);
    return { steps: steps.map(({ kind, count, detail, ts, requests }) => ({ kind, count, detail, ...(requests === 1 && cost({ kind, ts, detail })) })), links: this.links(id, SHOWN, trail), ...this.made(id, trail) };
  }

  /** How many links a run made, and how many of them can still be taken back with it. */
  made(id: string, trail = new LinkTrail(this.store.db)) {
    const made = this.store.db.query(`SELECT e.id, e.ts, e.record_id, e.other_id, e.relationship_id, r.status = 'active' AND r.updated_at = r.created_at AS untouched
      FROM (SELECT * FROM ${EVENTS} AND e.kind = 'linked' AND ${KEY} = ?) e LEFT JOIN record_relationships r ON r.id = e.relationship_id`).all(id) as (EventRow & { untouched: number | null })[];
    // Only a link whose record was deleted or moved has to be followed.
    const undoable = made.filter((row) => [row.record_id, row.other_id].some((end) => !end || trail.moved(end)) ? this.current(row, trail).state === 'made' : row.untouched).length;
    return { total: made.length, undoable };
  }

  private events(run: string, limit = -1) {
    if (!RUN.test(run)) throw new LumenError('not_found', 404);
    return this.store.db.query(`SELECT e.id, e.ts, e.record_id, e.other_id, e.relationship_id FROM ${EVENTS} AND e.kind = 'linked' AND ${KEY} = ? ORDER BY e.id LIMIT ?`)
      .all(run, limit) as EventRow[];
  }

  links(run: string, limit?: number, trail = new LinkTrail(this.store.db)): ImprovedLink[] { return this.events(run, limit).map((row) => this.describe(row, trail)); }

  /** Both records and the link between them as they are now. */
  private current(row: EventRow, trail: LinkTrail) {
    const found = row.relationship_id && row.record_id && row.other_id ? trail.follow(row.relationship_id, row.record_id, row.other_id) : null;
    const [record, other] = [found && this.store.links.describe(found.source), found && this.store.links.describe(found.target)];
    const state: LinkState = !record || !other ? 'gone' : found?.shown?.status !== 'active' ? 'undone' : found.theirs ? 'changed' : 'made';
    return { state, record, other, found };
  }

  private describe(row: EventRow, trail: LinkTrail): ImprovedLink {
    const { state, record, other, found } = this.current(row, trail);
    // Words about a record that is deleted go with it. They are here again when it comes back.
    if (state === 'gone') return { id: row.id, state, record: null, other: null, label: '', reason: null, link: null, revision: 0 };
    return { id: row.id, state, record, other, label: found!.label, reason: this.reason(row), link: found!.shown?.id ?? null, revision: found!.shown?.updated_at ?? 0 };
  }

  /** The words of the suggestion this link was made from. One made about the same two records later is not the reason. */
  private reason({ record_id: a, other_id: b, ts }: EventRow) {
    const idea = this.store.db.query(`SELECT reason FROM mind_ideas WHERE state = 'accepted' AND id NOT GLOB 'duplicate.*' AND id NOT GLOB 'verify.*' AND created_at <= ?3
      AND ((source_id = ?1 AND target_id = ?2) OR (source_id = ?2 AND target_id = ?1)) LIMIT 1`).get(a, b, ts) as { reason: string } | null;
    return idea?.reason || null;
  }

  /** Takes back one link as the person saw it, also one they renamed. `link` is the one their page named: another one between the two records stays. */
  undoLink(event: number, link: string, seen: number): { ok: true } {
    return this.store.db.transaction(() => {
      const row = this.store.db.query("SELECT id, ts, record_id, other_id, relationship_id FROM mind_events WHERE id = ? AND kind = 'linked'").get(event) as EventRow | null;
      if (!row) throw new LumenError('not_found', 404);
      const { state, found } = this.current(row, new LinkTrail(this.store.db));
      if (state === 'gone' || found?.shown?.id !== link) throw new LumenError('learning_stale', 409);
      this.remove(found.shown.id, seen);
      this.clear([...found.hidden.lumens, ...found.hidden.named]);
      return { ok: true as const };
    }).immediate();
  }

  /**
   * Takes back every link of a run that is still Lumen's, see LinkTrail for the rule. One that is the person's stays, wherever
   * it is. One out of sight with a deleted record goes too, so that it does not come back with the record.
   */
  undoRun(run: string): Improved {
    return this.store.db.transaction(() => {
      const result: Improved = { undone: 0, kept: 0, gone: 0 };
      const trail = new LinkTrail(this.store.db);
      for (const row of this.events(run)) {
        const { state, found } = this.current(row, trail);
        // One undone before is not counted again.
        if (!found?.shown || found.shown.status !== 'active') continue;
        if (found.theirs) { result.kept += 1; continue; }
        if (state === 'made') { this.remove(found.shown.id, found.shown.updated_at); result.undone += 1; }
        else { this.relationships.remove(found.shown.id); result.gone += 1; }
        this.clear(found.hidden.lumens);
      }
      return result;
    }).immediate();
  }

  /** The rows that moves left out of sight go with the link, so that taking a move back does not bring it back. */
  private clear(rows: LinkRow[]) { for (const id of new Set(rows.map((row) => row.id))) this.relationships.remove(id); }

  /** A removed link is not suggested or made again. */
  private remove(id: string, seen: number) {
    const { sourceId, targetId } = this.relationships.remove(id, seen);
    this.timeline.add({ kind: 'unlinked', recordId: sourceId, otherId: targetId });
  }
}
