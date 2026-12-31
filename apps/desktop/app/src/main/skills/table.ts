import { compatible } from '../engine/contract.ts';
import { randomUUID } from 'node:crypto';
import { skill, switches } from '../../shared/skills.ts';
import { LIMIT_MS, send } from '../engine/calls.ts';
import type { EngineHost } from '../engine/host.ts';
import { lockTurn } from '../lock/state.ts';
import type { Page } from '../pages/bridge.ts';
import type { OwnTable } from '../pages/own-calls.ts';

function record(value: unknown): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}

// The library also contains personal text. Only switch positions leave main.
export function skillState(value: unknown) {
  if (
    !record(value) ||
    !switches(value.builtinOff) ||
    typeof value.revision !== 'string' ||
    !/^[0-9a-f]{32}$/.test(value.revision)
  )
    throw new Error();
  return { off: value.builtinOff, revision: value.revision };
}

export function skillsTable(host: EngineHost, changed: () => void): OwnTable {
  const seen = new WeakMap<
    Page,
    {
      ticket: string;
      project: string;
      revision: string;
      current(): boolean;
    }
  >();
  const busy = new WeakSet<Page>();
  const failed = { ok: false, why: 'failed' } as const;
  return {
    names: ['skills.list', 'skills.set'],
    afterClick: ['skills.set'],
    async run(name, value, current, page) {
      if (busy.has(page) || !record(value)) return failed;
      const write = name === 'skills.set';
      const last = seen.get(page);
      if (write) {
        if (
          !last ||
          !last.current() ||
          Object.keys(value).length !== 3 ||
          value.ticket !== last.ticket ||
          !skill(value.skill) ||
          typeof value.enabled !== 'boolean'
        )
          return failed;
      } else if (name !== 'skills.list' || Object.keys(value).length)
        return failed;
      const engine = host.engine();
      if (!engine || !compatible(engine.contract)) return failed;
      const account = host.turn();
      const lock = lockTurn();
      const valid = () => {
        const now = host.engine();
        return (
          current() &&
          !page.route?.aborted &&
          host.isOpen() &&
          account() &&
          lock === lockTurn() &&
          now === engine &&
          now.origin === engine.origin &&
          now.secret === engine.secret &&
          compatible(now.contract)
        );
      };
      if (!valid()) return failed;
      busy.add(page);
      seen.delete(page);
      let attempted = false;
      try {
        const project = await host.project(page, engine);
        if (!valid()) return failed;
        if (
          write &&
          (!last ||
            project !== last.project ||
            !(await host.maySend()) ||
            !valid() ||
            !last.current())
        )
          return failed;
        const timeout = AbortSignal.timeout(LIMIT_MS);
        const signal = page.route
          ? AbortSignal.any([timeout, page.route])
          : timeout;
        attempted = write;
        const answer = await send(
          engine,
          write
            ? {
                method: 'PUT',
                path: '/api/studio/builtin',
                body: {
                  revision: last?.revision,
                  skill: value.skill,
                  enabled: value.enabled,
                },
              }
            : { method: 'GET', path: '/api/studio' },
          project,
          { sends: 512, takes: 2 * 1024 * 1024 },
          signal
        );
        if (!valid()) throw new Error();
        const { revision, off } = skillState(answer);
        if (
          write &&
          (revision === last?.revision ||
            off.some((key) => key === value.skill) === value.enabled)
        )
          throw new Error();
        const ticket = randomUUID();
        seen.set(page, { ticket, project, revision, current: valid });
        return { ok: true, value: { ticket, off } };
      } catch {
        return attempted ? { ok: false, why: 'unknown' } : failed;
      } finally {
        busy.delete(page);
        if (attempted) changed();
      }
    },
  };
}
