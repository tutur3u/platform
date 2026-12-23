import { expect, test } from 'bun:test';
import { openApp } from '../src/app';
import { RelationshipStore } from '../src/db/relationships';
import { LumenError } from '../src/errors';
import { newRun } from '../src/mind/improvements';
import type { Improved, ImprovedLink, ImprovementRun } from '../src/mind/types';
import { dispatch } from '../src/server/router';
import { memoryKeychain, temporaryHome } from './helpers';

// Random work on links Lumen made and on their records, then Undo of every run. The test keeps its own notes of what the
// person changed and which run a link comes from, and never asks the code under test. SEQUENCES=100 FROM=200 for a longer search.
const [SEQUENCES, FROM] = [Number(process.env.SEQUENCES) || 20, Number(process.env.FROM) || 1];
const STEPS = 12;
type Row = { id: string; source: string; target: string; label: string; active: number; visible: number };
type Moved = { from: string; to: string; undo: object };

function random(seed: number) {
  let state = seed * 0x9e3779b1;
  const next = () => { state = (state + 0x6d2b79f5) | 0; let t = Math.imul(state ^ (state >>> 15), 1 | state); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return { chance: (part: number) => next() < part, pick: <T>(list: readonly T[]) => list[Math.floor(next() * list.length)]! };
}

async function sequence(seed: number, steps: string[]) {
  const data = temporaryHome();
  const app = openApp(data.home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  try {
    const { chance, pick } = random(seed);
    // In a quiet sequence the person changes no link, so nothing of Lumen may stay. An earlier build did not mark copies of changed links.
    const [quiet, older] = [chance(0.3), chance(0.4)];
    const call = <T>(method: string, path: string, body?: unknown) => dispatch(app.routes, new Request(`http://localhost${path}`, {
      method, ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) })) as Promise<T>;
    const relationships = new RelationshipStore(app.db, app.store.links);
    const datasets = ['One', 'Two', 'Three'].map((name) => app.store.createCollection({ name, fields: [{ key: 'title', label: 'Title', type: 'text', required: true }] }).id);
    const live = app.store.createRecords(datasets[0]!, ['Crane', 'Harbour', 'Ferry'].map((title) => ({ title }))).map(({ id }) => id);
    const rows = () => app.db.query(`SELECT r.id, r.source_id AS source, r.target_id AS target, lower(r.label) AS label, r.status = 'active' AS active, a.deleted = 0 AND b.deleted = 0 AS visible
      FROM record_relationships r JOIN records a ON a.id = r.source_id JOIN records b ON b.id = r.target_id WHERE r.origin_ref = 'autopilot' ORDER BY r.created_at, r.rowid`).all() as Row[];
    const shown = () => rows().filter((row) => row.active && row.visible);

    const touched = new Set<string>();
    const runsOf = new Map<string, Set<string>>();
    const runs: string[] = [];
    const moves: Moved[] = [];
    const trash: object[][] = [];
    const originals: string[] = [];

    /** Lumen links two records that have no link and whose link nobody refused. */
    const link = (source: string, target: string) => {
      if (rows().some((row) => row.active && [row.source, row.target].includes(source) && [row.source, row.target].includes(target)) || relationships.wasRemoved(source, target, 'is part of')) return false;
      const run = newRun();
      const { relationship } = relationships.create({ sourceId: source, targetId: target, label: 'is part of', origin: 'suggestion', originRef: 'autopilot' });
      app.mind.timeline.add({ kind: 'linked', sourceId: run, recordId: source, otherId: target, relationshipId: relationship.id, detail: 'is part of' });
      runs.push(run);
      runsOf.set(relationship.id, new Set([run]));
      return true;
    };
    /** What a copy is made of: the change and the run go with it. */
    const inherit = (before: Row[], swap: Map<string, string>) => {
      const after = rows();
      for (const row of before) {
        if (!row.active || (!swap.has(row.source) && !swap.has(row.target))) continue;
        const [source, target] = [swap.get(row.source) ?? row.source, swap.get(row.target) ?? row.target];
        const copy = after.find((item) => item.active && item.label === row.label && item.source === source && item.target === target);
        if (!copy) continue;
        if (touched.has(row.id)) touched.add(copy.id);
        runsOf.set(copy.id, new Set([...(runsOf.get(copy.id) ?? []), ...runsOf.get(row.id)!]));
      }
      return after.filter((row) => !before.some(({ id }) => id === row.id));
    };
    const takeBack = async () => {
      const last = moves.pop()!;
      const before = rows();
      try { await call('POST', '/api/records/undo-convert', last.undo); } catch (error) { if (error instanceof LumenError) return false; throw error; }
      inherit(before, new Map([[last.to, last.from]]));
      live.splice(live.indexOf(last.to), 1, last.from);
      return true;
    };
    const bringBack = async () => {
      const items = trash.pop()!;
      // After old versions were cleaned up there is nothing to bring back.
      try { await call('POST', '/api/records/undo-delete', { items }); } catch (error) { if (error instanceof LumenError) return false; throw error; }
      live.push(...(items as { id: string }[]).map(({ id }) => id));
      return true;
    };
    const lines = async (run: string) => (await call<{ links: ImprovedLink[] }>('GET', `/api/improve/runs/${run}`)).links;

    const work: Record<string, () => boolean | Promise<boolean>> = {
      move: async () => {
        if (!live.length) return false;
        const from = pick(live);
        const before = rows();
        const to = pick(datasets.filter((id) => id !== app.store.getRecord(from).collectionId));
        const { records: [record], undo } = await call<{ records: { id: string }[]; undo: object }>('POST', `/api/collections/${to}/convert`, { ids: [from], mapping: { title: 'title' }, move: true });
        for (const { id } of inherit(before, new Map([[from, record!.id]]))) if (older) app.db.query('UPDATE record_relationships SET updated_at = created_at WHERE id = ?').run(id);
        live.splice(live.indexOf(from), 1, record!.id);
        moves.push({ from, to: record!.id, undo });
        originals.push(from);
        return true;
      },
      takeBack: () => moves.length > 0 && takeBack(),
      trash: async () => {
        if (live.length < 3) return false;
        const id = pick(live);
        trash.push((await call<{ undo: object[] }>('POST', '/api/records/delete', { ids: [id], withUndo: true })).undo);
        live.splice(live.indexOf(id), 1);
        return true;
      },
      bringBack: () => trash.length > 0 && bringBack(),
      cleanUp: async () => {
        app.db.query('UPDATE record_versions SET ts = ts - ?').run(100 * 86_400_000);
        const { token } = await call<{ token: string }>('POST', '/api/retention/preview', { category: 'versions', keep: 30 });
        await call('POST', `/api/retention/${token}/confirm`, { confirm: true });
        return true;
      },
      ...(quiet ? {} : {
        again: () => live.length > 1 && link(live[0]!, live[1]!),
        rename: async () => {
          const row = shown().length ? pick(shown()) : null;
          if (!row) return false;
          try { await call('PATCH', `/api/relationships/${row.id}`, { label: pick(['stands in', 'belongs to', 'is part of']) }); } catch (error) { if (error instanceof LumenError) return false; throw error; }
          touched.add(row.id);
          return true;
        },
        remove: async () => { const row = shown().length ? pick(shown()) : null; if (row) await call('DELETE', `/api/relationships/${row.id}`); return Boolean(row); },
        restore: async () => {
          const gone = rows().filter((row) => !row.active && row.visible);
          if (!gone.length) return false;
          const row = pick(gone);
          const { id } = await call<{ id: string }>('POST', `/api/relationships/${row.id}/restore`);
          touched.add(id);
          return true;
        },
        undoOne: async () => {
          const run = pick(runs);
          const [line] = await lines(run);
          if (!line || !['made', 'changed'].includes(line.state)) return false;
          const before = shown();
          await call('POST', `/api/improve/links/${line.id}/undo`, { link: line.link, seen: line.revision });
          const left = new Set(shown().map(({ id }) => id));
          const went = before.filter(({ id }) => !left.has(id));
          expect(went.map((row) => [row.label, row.source, row.target])).toEqual([[line.label.toLowerCase(), line.record!.id, line.other!.id]]);
          expect(runsOf.get(went[0]!.id)!.has(run)).toBe(true);
          return true;
        },
        // The original of a moved record comes back from the trash while the new one lives.
        both: async () => {
          const id = originals.pop();
          if (!id || live.includes(id) || trash.flat().some((item) => (item as { id: string }).id === id)) return false;
          const version = app.db.query('SELECT max(id) AS id FROM record_versions WHERE record_id = ?').get(id) as { id: number };
          try { await call('POST', '/api/records/undo-delete', { items: [{ id, version: version.id }] }); } catch (error) { if (error instanceof LumenError) return false; throw error; }
          live.push(id);
          return true;
        },
      }),
    };

    link(live[0]!, live[1]!);
    link(live[2]!, live[1]!);
    const names = [...Object.keys(work), 'move', 'move', 'move', 'takeBack', 'takeBack', 'takeBack', ...(quiet ? [] : ['rename', 'remove', 'restore', 'restore', 'again'])];
    while (steps.length < STEPS) { const name = pick(names); if ((name !== 'cleanUp' || steps.at(-1) !== name) && await work[name]!()) steps.push(name); }

    for (const run of runs) {
      const before = rows().filter((row) => row.active);
      const states = (await lines(run)).map(({ state }) => state);
      const { undoable } = (await call<{ runs: ImprovementRun[] }>('GET', '/api/improve/runs')).runs.find(({ id }) => id === run)!;
      const result = await call<Improved>('POST', `/api/improve/runs/${run}/undo`);
      const left = new Set(rows().filter((row) => row.active).map(({ id }) => id));
      const went = before.filter(({ id }) => !left.has(id));
      expect(went.filter(({ id }) => touched.has(id))).toEqual([]);
      expect(went.filter(({ id }) => !runsOf.get(id)!.has(run))).toEqual([]);
      const made = states.filter((state) => state === 'made').length;
      expect([went.filter((row) => row.visible).length, result.undone, undoable]).toEqual([made, made, made]);
      expect(result.kept).toBeGreaterThanOrEqual(states.filter((state) => state === 'changed').length);
      if (!result.undone && !result.gone) expect(went).toEqual([]);
      expect(await call<Improved>('POST', `/api/improve/runs/${run}/undo`)).toEqual({ undone: 0, kept: result.kept, gone: 0 });
    }
    if (quiet) {
      // Nothing comes back with a record or with a move that is taken back.
      while (trash.length) await bringBack();
      expect(shown()).toEqual([]);
      while (moves.length) await takeBack();
      expect(shown()).toEqual([]);
    }
  } finally { app.close(); data.cleanup(); }
}

test('after any work on links and records, Undo of a run takes only what is still as Lumen made it, and says so', async () => {
  for (let seed = FROM; seed < FROM + SEQUENCES; seed += 1) {
    const steps: string[] = [];
    try { await sequence(seed, steps); } catch (error) { throw new Error(`Sequence ${seed}: ${steps.join(', ')}`, { cause: error }); }
  }
}, 60_000 + SEQUENCES * 1_000);
