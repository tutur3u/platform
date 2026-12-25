import { DurableObject } from 'cloudflare:workers';
import { Buffer } from 'node:buffer';
import { readBoundedJson } from '../protocol';
import type { JudgeEnv } from './environment';

/** Any value works: the token never leaves the staging Worker. */
export const STAGING_TOKEN = 'staging-only';

export interface StagingRun {
  runId: string;
  status: 'queued' | 'running' | 'succeeded' | 'failed';
  events: string[];
  completions: number;
  refusals: number;
}
type RunRow = {
  run_id: string;
  command: string;
  status: StagingRun['status'];
  events: string;
  completions: number;
  refusals: number;
};
interface Delivery {
  runId: string;
  events?: { eventType: string; message: string }[];
  completion?: { exitCode: number; status: 'succeeded' | 'failed' };
}

/**
 * Staging only: answers the runner routes the way Web does, from its own
 * synthetic queue. `lose` makes it store the next deliveries but answer 503,
 * as when a reply is lost on the way back.
 */
export class StagingQueue extends DurableObject<JudgeEnv> {
  private lose = 0;

  constructor(ctx: DurableObjectState, env: JudgeEnv) {
    super(ctx, env);
    ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS runs (
        run_id TEXT PRIMARY KEY, command TEXT NOT NULL, status TEXT NOT NULL,
        events TEXT NOT NULL, completions INTEGER NOT NULL,
        refusals INTEGER NOT NULL, position INTEGER NOT NULL)`);
    ctx.storage.sql.exec(
      'CREATE TABLE IF NOT EXISTS runner (singleton INTEGER PRIMARY KEY, judge TEXT NOT NULL)'
    );
  }

  enqueue(payloads: unknown[], loseReplies = 0) {
    this.lose = loseReplies;
    return payloads.map((payload, index) => {
      const runId = crypto.randomUUID();
      this.ctx.storage.sql.exec(
        "INSERT INTO runs VALUES (?, ?, 'queued', '[]', 0, 0, ?)",
        runId,
        JSON.stringify([
          '__ttr_judge_v1__',
          Buffer.from(JSON.stringify(payload)).toString('base64url'),
        ]),
        Date.now() * 100 + index
      );
      return runId;
    });
  }

  read(runIds: string[]): (StagingRun | null)[] {
    return runIds.map((runId) => {
      const row = this.row(runId);
      return row
        ? {
            runId,
            status: row.status,
            events: JSON.parse(row.events),
            completions: row.completions,
            refusals: row.refusals,
          }
        : null;
    });
  }

  runner(): unknown {
    const [row] = this.ctx.storage.sql.exec<{ judge: string }>(
      'SELECT judge FROM runner WHERE singleton = 1'
    );
    return row ? JSON.parse(row.judge) : null;
  }

  private row(runId: string) {
    const [row] = this.ctx.storage.sql.exec<RunRow>(
      'SELECT run_id, command, status, events, completions, refusals FROM runs WHERE run_id = ?',
      runId
    );
    return row;
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('X-Devbox-Runner-Token') !== STAGING_TOKEN)
      return new Response(null, { status: 401 });
    const route = new URL(request.url).pathname.split('/').at(-1);
    if (route === 'poll' && request.method === 'GET') return this.poll();
    if (request.method !== 'POST') return new Response(null, { status: 404 });
    const body = await readBoundedJson(request, 1024 * 1024);
    if (route === 'heartbeat') {
      const { judge } = (body as { capabilities: { judge: object } })
        .capabilities;
      this.ctx.storage.sql.exec(
        'INSERT OR REPLACE INTO runner VALUES (1, ?)',
        JSON.stringify(judge)
      );
      return Response.json({});
    }
    if (route === 'events') return this.deliver(body as Delivery);
    return new Response(null, { status: 404 });
  }

  private poll() {
    const judge = this.runner() as { ready?: boolean } | null;
    const [next] = judge?.ready
      ? this.ctx.storage.sql.exec<{ run_id: string; command: string }>(
          `UPDATE runs SET status = 'running' WHERE run_id = (
             SELECT run_id FROM runs WHERE status = 'queued'
             ORDER BY position LIMIT 1)
           RETURNING run_id, command`
        )
      : [];
    return Response.json({
      jobs: next
        ? [
            {
              runId: next.run_id,
              command: JSON.parse(next.command),
              timeoutSeconds: 1500,
            },
          ]
        : [],
    });
  }

  private deliver({ runId, events, completion }: Delivery) {
    const row = this.row(runId);
    if (row?.status !== 'running') {
      this.ctx.storage.sql.exec(
        'UPDATE runs SET refusals = refusals + 1 WHERE run_id = ?',
        runId
      );
      return new Response(null, { status: 404 });
    }
    this.ctx.storage.sql.exec(
      `UPDATE runs SET events = ?, completions = completions + ?, status = ?
       WHERE run_id = ?`,
      JSON.stringify([
        ...JSON.parse(row.events),
        ...(events ?? []).map(({ message }) => message),
      ]),
      completion ? 1 : 0,
      completion?.status ?? 'running',
      runId
    );
    if (this.lose > 0) {
      this.lose -= 1;
      return new Response(null, { status: 503 });
    }
    return Response.json({});
  }
}
