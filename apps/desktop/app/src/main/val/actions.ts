import { randomUUID } from 'node:crypto';
import {
  recent,
  messageLimit,
  type Turn,
} from '../../shared/val/conversation.ts';
import type { ValReply } from '../../shared/val/actions.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import type { startVal, TrustedKeySession } from './start.ts';

type Gate = ReturnType<typeof startVal>;
type Proof = NonNullable<Awaited<ReturnType<Gate['approve']>>>;
export type ValOperation =
  | { kind: 'models' }
  | { kind: 'text'; model: string; text: string; history?: readonly Turn[] };
export type ValService = {
  generation(): number;
  verify(session: TrustedKeySession, signal: AbortSignal): Promise<boolean>;
  /** Includes the project's outgoing, offline, private and local-only policies. */
  permitted(): boolean;
  /** Fresh authenticated read, serialized after outstanding writes. Never use cached absence. */
  readKeyStatus(
    session: TrustedKeySession,
    signal: AbortSignal
  ): Promise<
    'present' | 'absent' | 'unknown' | 'damaged' | 'unavailable' | 'elsewhere'
  >;
  /** Requests secure native entry. No credential crosses a page call. */
  enroll(
    session: TrustedKeySession,
    current: () => boolean,
    signal: AbortSignal
  ): Promise<'saved' | 'cancelled' | 'failed' | 'unknown'>;
  confirm(action: { kind: 'remove' }, signal: AbortSignal): Promise<boolean>;
  exchange(
    action: ValOperation,
    proof: Proof,
    signal: AbortSignal,
    progress: (text: string) => void
  ): Promise<ValReply>;
};

const invalid = { ok: false, why: 'not-allowed' } as const;
const ok = (value: unknown) => ({ ok: true as const, value });
const id = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,119}$/.test(value);
const plain = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length <= messageLimit &&
  !!value.trim() &&
  value.isWellFormed() &&
  !/[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\p{Zl}\p{Zp}]/u.test(
    value.replaceAll('\n', '')
  );

export function valActions(
  gate: Gate,
  changed: () => void,
  service?: ValService
): OwnTable {
  let catalogue:
    | { session: TrustedKeySession; generation: number; ids: string[] }
    | undefined;
  let previous:
    | {
        token: string;
        route: AbortSignal;
        session: TrustedKeySession;
        round: number;
        generation: number;
        model: string;
        turns: Turn[];
      }
    | undefined;
  function forget() {
    previous?.route.removeEventListener('abort', forget);
    previous?.session.signal.removeEventListener('abort', forget);
    previous = undefined;
  }
  let active: AbortController | undefined;
  let partial = '';
  let reviewing: AbortSignal | undefined;
  let reviewingRound: number | undefined;
  const write = [
    'val.verify',
    'val.enroll',
    'val.remove',
    'val.list',
    'val.review',
  ];
  return {
    names: [
      'val.progress',
      'val.forget',
      'val.keyState',
      'val.catalogue',
      'val.cancel',
      ...write,
    ],
    afterClick: [...write, 'val.cancel'],
    asks: write,
    async run(name, value, current, page) {
      if (!service || !current()) return invalid;
      if (name === 'val.cancel') {
        if (
          !active ||
          !page.route ||
          reviewing !== page.route ||
          page.route.aborted ||
          !value ||
          typeof value !== 'object' ||
          Array.isArray(value) ||
          Object.keys(value).length !== 1 ||
          !('round' in value) ||
          value.round !== reviewingRound
        )
          return invalid;
        active.abort();
        return ok({ kind: 'done' });
      }
      const state = gate.context();
      if (!state) return invalid;
      const { session, round, saved, on } = state;
      const generation = service.generation();
      const valid = () => {
        const next = gate.context();
        return (
          current() &&
          next?.session === session &&
          next.round === round &&
          generation === service.generation() &&
          !session.signal.aborted
        );
      };
      if (
        catalogue?.session !== session ||
        catalogue.generation !== generation ||
        !on ||
        !saved
      )
        catalogue = undefined;
      if (name === 'val.keyState') {
        const signal = page.route
          ? AbortSignal.any([page.route, session.signal])
          : session.signal;
        const status = await service.readKeyStatus(session, signal);
        // This app takes no key, which matters only to somebody who uses Val.
        if (valid() && !signal.aborted && status === 'elsewhere')
          return ok(on || saved ? { on, saved, round, problem: status } : null);
        if (
          valid() &&
          !signal.aborted &&
          (status === 'damaged' || status === 'unavailable')
        )
          return ok({ on, saved, round, problem: status });
        if (
          !valid() ||
          signal.aborted ||
          (status !== 'present' && status !== 'absent')
        )
          return invalid;
        const present = status === 'present';
        return ok(on || present ? { on, saved: present, round } : null);
      }
      if (name === 'val.catalogue')
        return ok(
          catalogue && service.permitted()
            ? { ids: catalogue.ids, round }
            : null
        );
      if (
        !value ||
        typeof value !== 'object' ||
        Array.isArray(value) ||
        !('round' in value) ||
        value.round !== round
      )
        return invalid;
      if (name === 'val.forget') {
        if (
          !previous ||
          previous.route !== page.route ||
          !('continuation' in value) ||
          value.continuation !== previous.token
        )
          return invalid;
        forget();
        return ok({ kind: 'done' });
      }
      if (name === 'val.progress')
        return active &&
          !active.signal.aborted &&
          page.route &&
          reviewing === page.route &&
          on &&
          saved &&
          service.permitted()
          ? ok(partial)
          : invalid;
      if (active || !write.includes(name)) return invalid;
      if (name !== 'val.review' && Object.keys(value).length !== 1)
        return invalid;
      const controller = new AbortController();
      active = controller;
      if (name === 'val.review') {
        reviewing = page.route;
        reviewingRound = round;
      }
      const signal = AbortSignal.any([
        controller.signal,
        session.signal,
        ...(page.route ? [page.route] : []),
      ]);
      let dispatched = false;
      try {
        if (name === 'val.verify') {
          if (!on || !saved || !gate.mayUse() || !valid() || signal.aborted)
            return invalid;
          const verified = await service.verify(session, signal);
          if (!valid() || signal.aborted || !gate.mayUse()) return invalid;
          return ok({ kind: verified ? 'done' : 'key-error' });
        }
        if (name === 'val.remove') {
          if (!saved || !valid() || signal.aborted)
            return ok({ kind: 'remove-failed' });
          if (!(await service.confirm({ kind: 'remove' }, signal)))
            return ok({ kind: 'cancelled' });
          if (!valid() || signal.aborted) return invalid;
          catalogue = undefined;
          const removed = await gate.remove(round).catch(() => false);
          changed();
          return ok({
            kind: removed ? 'done' : 'remove-failed',
          });
        }
        if (!on || !gate.mayUse() || !service.permitted()) return invalid;
        if (name === 'val.enroll') {
          if (saved) return invalid;
          const current = () =>
            valid() && gate.mayUse() && service.permitted() && !signal.aborted;
          // Require a fresh read even after a lost page reply, reload or restart.
          const status = await service.readKeyStatus(session, signal);
          if (status === 'elsewhere') return invalid;
          if (status === 'damaged' || status === 'unavailable')
            return ok({ kind: 'key-error' });
          if (status !== 'absent' || !current())
            return ok({ kind: 'uncertain' });
          dispatched = true;
          const result = await service.enroll(session, current, signal);
          changed();
          if (result === 'cancelled' || result === 'failed')
            return ok({ kind: result });
          return ok({
            kind:
              result === 'saved' && !signal.aborted && session.current()
                ? 'done'
                : 'uncertain',
          });
        }
        if (!saved) return invalid;
        let action: ValOperation;
        if (name === 'val.list') action = { kind: 'models' };
        else {
          if (
            !page.route ||
            page.route.aborted ||
            Object.keys(value).length !== ('continuation' in value ? 4 : 3) ||
            !('model' in value) ||
            !('text' in value) ||
            !id(value.model) ||
            !catalogue?.ids.includes(value.model) ||
            !plain(value.text)
          )
            return invalid;
          let history: Turn[] = [];
          if ('continuation' in value) {
            if (
              !previous ||
              previous.token !== value.continuation ||
              previous.model !== value.model ||
              previous.route !== page.route ||
              previous.round !== round ||
              previous.session !== session ||
              previous.generation !== generation
            )
              return invalid;
            history = previous.turns;
          } else forget();
          action = {
            kind: 'text',
            model: value.model,
            text: value.text,
            history,
          };
        }
        const still = () => !signal.aborted && valid() && service.permitted();
        const proof = await gate.approve(action, generation, still);
        if (!proof || !still()) return ok({ kind: 'cancelled' });
        if (action.kind === 'models') catalogue = undefined;
        dispatched = true;
        const reply = await service.exchange(action, proof, signal, (text) => {
          if (
            action.kind === 'text' &&
            active === controller &&
            !signal.aborted
          )
            partial = text;
        });
        // Hold the completed answer until the settled identity is known.
        const settling = gate.settling();
        if (settling) await settling;
        if (reply.kind === 'key-error')
          return valid() && gate.mayUse()
            ? ok(reply)
            : ok({ kind: action.kind === 'text' ? 'uncertain' : 'failed' });
        if (!still() || !gate.mayUse())
          return ok({ kind: action.kind === 'text' ? 'uncertain' : 'failed' });
        if (
          reply.kind === 'models' &&
          action.kind === 'models' &&
          reply.ids.length > 0 &&
          reply.ids.length <= 256 &&
          reply.ids.every(id)
        ) {
          catalogue = { session, generation, ids: [...reply.ids] };
          changed();
          return ok({ kind: 'done' });
        }
        if (reply.kind === 'text' && action.kind === 'text' && page.route) {
          forget();
          const token = randomUUID();
          previous = {
            token,
            route: page.route,
            session,
            round,
            generation,
            model: action.model,
            turns: recent([
              ...(action.history ?? []),
              { question: action.text, answer: reply.text },
            ]),
          };
          page.route.addEventListener('abort', forget, { once: true });
          session.signal.addEventListener('abort', forget, { once: true });
          return ok({ kind: 'text', text: reply.text, continuation: token });
        }
        if (reply.kind === 'refused') {
          if (reply.code === 'access') {
            catalogue = undefined;
            changed();
          }
          return ok({ kind: 'refused', code: reply.code });
        }
        return ok({
          kind:
            reply.kind === 'not sent'
              ? 'not sent'
              : action.kind === 'text'
                ? 'uncertain'
                : 'failed',
        });
      } catch {
        return ok({
          kind:
            name === 'val.enroll' || (dispatched && name === 'val.review')
              ? 'uncertain'
              : 'failed',
        });
      } finally {
        controller.abort();
        active = undefined;
        partial = '';
        reviewing = undefined;
        reviewingRound = undefined;
      }
    },
  };
}
