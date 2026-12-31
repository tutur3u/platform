import { isPlainMessage, type Turn } from '../../shared/val/conversation.ts';
import type { NotSaved, ValReply } from '../../shared/val/actions.ts';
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
  ): Promise<'present' | 'absent' | 'unknown' | 'damaged' | 'unavailable'>;
  /** Requests secure native entry. No credential crosses a page call. */
  enroll(
    session: TrustedKeySession,
    current: () => boolean,
    signal: AbortSignal,
    replace?: boolean
  ): Promise<'saved' | 'cancelled' | 'unknown' | NotSaved>;
  /** The names of the models that the saved key was offered last. */
  keptModels?(session: TrustedKeySession): string[] | null;
  keepModels?(session: TrustedKeySession, ids: readonly string[]): void;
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
/** What Chat may ask of Val. The page itself never reaches these. */
export type ValChat = {
  /** The models that the saved key may use now. */
  models(): readonly string[];
  /**
   * Sends one question. `text` gets the whole answer so far. The reply comes
   * only while the same person, key and agreement are still in use.
   */
  ask(
    question: { model: string; text: string; history: readonly Turn[] },
    current: () => boolean,
    stop: AbortSignal,
    text: (soFar: string) => void
  ): Promise<ValReply>;
};

export function valActions(
  gate: Gate,
  changed: () => void,
  service?: ValService
): OwnTable & { chat: ValChat } {
  let catalogue:
    | { session: TrustedKeySession; generation: number; ids: string[] }
    | undefined;
  let active: AbortController | undefined;
  /** One answer for Chat at a time. */
  let answering: AbortController | undefined;
  const write = ['val.verify', 'val.enroll', 'val.remove', 'val.list'];
  /** The list that belongs to the key of now, also after a restart. */
  function known(session: TrustedKeySession, generation: number) {
    const ids = service?.keptModels?.(session);
    if (!catalogue && ids?.every(id)) catalogue = { session, generation, ids };
    return catalogue;
  }
  /** Val no longer takes this key, so none of its models is offered. */
  function refused(session: TrustedKeySession) {
    catalogue = undefined;
    service?.keepModels?.(session, []);
    changed();
  }
  const usable = () => {
    const state = gate.context();
    return state?.on && state.saved && gate.mayUse() && service?.permitted()
      ? { ...state, service, generation: service.generation() }
      : null;
  };
  const chat: ValChat = {
    models() {
      const now = usable();
      if (!now) return [];
      if (
        catalogue?.session !== now.session ||
        catalogue.generation !== now.generation
      )
        catalogue = undefined;
      return known(now.session, now.generation)?.ids ?? [];
    },
    async ask({ model, text, history }, current, stop, soFar) {
      const now = usable();
      if (
        !now ||
        answering ||
        stop.aborted ||
        !current() ||
        !chat.models().includes(model) ||
        !isPlainMessage(text)
      )
        return { kind: 'not sent' };
      const { service, session, round, generation } = now;
      const controller = new AbortController();
      answering = controller;
      const signal = AbortSignal.any([controller.signal, session.signal, stop]);
      const still = () => {
        const next = usable();
        return (
          !signal.aborted &&
          current() &&
          next?.session === session &&
          next.round === round &&
          next.generation === generation
        );
      };
      let isHandedOver = false;
      try {
        const action = { kind: 'text', model, text, history } as const;
        const proof = await gate.approve(action, generation, still);
        if (!proof || !still()) return { kind: 'not sent' };
        isHandedOver = true;
        const reply = await service.exchange(action, proof, signal, (words) => {
          if (!signal.aborted) soFar(words);
        });
        // Hold the completed answer until the settled identity is known.
        const settling = gate.settling();
        if (settling) await settling;
        if (reply.kind === 'not sent') return reply;
        if (!still()) return { kind: 'uncertain' };
        if (reply.kind === 'refused' && reply.code === 'access')
          refused(session);
        return reply.kind === 'text' ||
          reply.kind === 'refused' ||
          reply.kind === 'key-error'
          ? reply
          : { kind: 'uncertain' };
      } catch {
        return { kind: isHandedOver ? 'uncertain' : 'not sent' };
      } finally {
        controller.abort();
        answering = undefined;
      }
    },
  };
  const table: OwnTable = {
    names: ['val.keyState', 'val.catalogue', ...write],
    afterClick: write,
    asks: write,
    async run(name, value, current, page) {
      if (!service || !current()) return invalid;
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
        const connected = on && present && !!known(session, generation);
        return ok(
          on || present ? { on, saved: present, connected, round } : null
        );
      }
      if (on && saved) known(session, generation);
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
      if (active || !write.includes(name)) return invalid;
      const replace =
        name === 'val.enroll' && 'replace' in value && value.replace === true;
      if (Object.keys(value).length !== +replace + 1) return invalid;
      const controller = new AbortController();
      active = controller;
      const signal = AbortSignal.any([
        controller.signal,
        session.signal,
        ...(page.route ? [page.route] : []),
      ]);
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
          answering?.abort();
          const removed = await gate.remove(round).catch(() => false);
          changed();
          return ok({
            kind: removed ? 'done' : 'remove-failed',
          });
        }
        if (!on || !gate.mayUse() || !service.permitted()) return invalid;
        if (name === 'val.enroll') {
          if (saved !== replace) return invalid;
          const current = () =>
            valid() && gate.mayUse() && service.permitted() && !signal.aborted;
          // Require a fresh read even after a lost page reply, reload or restart.
          const status = await service.readKeyStatus(session, signal);
          if (status === 'damaged' || status === 'unavailable')
            return ok({ kind: 'key-error' });
          if (status !== (replace ? 'present' : 'absent') || !current())
            return ok({ kind: 'uncertain' });
          const result = await service.enroll(
            session,
            current,
            signal,
            replace
          );
          changed();
          if (result !== 'saved' && result !== 'unknown')
            return ok({ kind: result });
          return ok({
            kind:
              result === 'saved' && !signal.aborted && session.current()
                ? 'done'
                : 'uncertain',
          });
        }
        if (!saved) return invalid;
        const action: ValOperation = { kind: 'models' };
        const still = () => !signal.aborted && valid() && service.permitted();
        const proof = await gate.approve(action, generation, still);
        if (!proof || !still()) return ok({ kind: 'cancelled' });
        catalogue = undefined;
        const reply = await service.exchange(action, proof, signal, () => {});
        // Hold the completed answer until the settled identity is known.
        const settling = gate.settling();
        if (settling) await settling;
        if (reply.kind === 'key-error')
          return valid() && gate.mayUse() ? ok(reply) : ok({ kind: 'failed' });
        if (!still() || !gate.mayUse()) return ok({ kind: 'failed' });
        if (
          reply.kind === 'models' &&
          reply.ids.length > 0 &&
          reply.ids.length <= 256 &&
          reply.ids.every(id)
        ) {
          catalogue = { session, generation, ids: [...reply.ids] };
          service.keepModels?.(session, reply.ids);
          changed();
          return ok({ kind: 'done' });
        }
        if (reply.kind === 'refused') {
          if (reply.code === 'access') refused(session);
          return ok({ kind: 'refused', code: reply.code });
        }
        return ok({ kind: reply.kind === 'not sent' ? 'not sent' : 'failed' });
      } catch {
        return ok({
          kind: name === 'val.enroll' ? 'uncertain' : 'failed',
        });
      } finally {
        controller.abort();
        active = undefined;
      }
    },
  };
  return {
    ...table,
    chat,
    async run(name, value, current, page) {
      const answer = await table.run(name, value, current, page);
      if (name !== 'val.enroll' || !answer.ok) return answer;
      const reply = answer.value as ValReply;
      const state = gate.context();
      if (reply.kind !== 'done' || !current() || !state?.saved) return answer;
      // The window said that the key goes to Val for its models. A no from
      // there takes nothing back: the key is saved.
      const { round } = state;
      const listed = await table.run('val.list', { round }, current, page);
      const then = listed.ok ? (listed.value as ValReply) : null;
      return ok({ kind: 'done', connected: then?.kind === 'done' });
    },
  };
}
