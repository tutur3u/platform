import { isPlainMessage, type Turn } from '../../shared/val/conversation.ts';
import type { KeyList } from '../../shared/ai-models.ts';
import { type ValReply, valAnswer } from '../../shared/val/actions.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import type { Enrolled } from './enroll.ts';
import { isKeyName } from './keyring.ts';
import type { startVal, TrustedKeySession } from './start.ts';
import type { ValRemoval } from './words.ts';

type Gate = ReturnType<typeof startVal>;
type Proof = NonNullable<Awaited<ReturnType<Gate['approve']>>>;
export type ValOperation =
  /** `key`: another key than the one in use. */
  | { kind: 'models'; key?: string }
  | { kind: 'text'; model: string; text: string; history?: readonly Turn[] };
export type ValService = {
  generation(): number;
  verify(session: TrustedKeySession, signal: AbortSignal): Promise<boolean>;
  /** Includes the project's outgoing, offline, private and local-only policies. */
  permitted(): boolean;
  /**
   * Fresh authenticated read, serialized after outstanding writes. Never use
   * cached absence. Without `key` it is about the key in use.
   */
  readKeyStatus(
    session: TrustedKeySession,
    signal: AbortSignal,
    key?: string
  ): Promise<'present' | 'absent' | 'unknown' | 'damaged' | 'unavailable'>;
  /** Requests secure native entry. No credential crosses a page call. */
  enroll(
    session: TrustedKeySession,
    current: () => boolean,
    signal: AbortSignal,
    how?: { replace?: string; label?: string }
  ): Promise<Enrolled>;
  /** The names and states of the saved keys, and which one is used. */
  keys(session: TrustedKeySession): KeyList | null;
  /** Only after the person chose it. */
  use(session: TrustedKeySession, key: string): boolean;
  rename(session: TrustedKeySession, key: string, label: string): boolean;
  /** The names of the models that the saved key was offered last. */
  keptModels?(session: TrustedKeySession): string[] | null;
  keepModels?(
    session: TrustedKeySession,
    ids: readonly string[],
    key?: string
  ): void;
  confirm(
    action: { kind: 'remove' } & ValRemoval,
    signal: AbortSignal
  ): Promise<boolean>;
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
const keyId = (value: unknown): value is string =>
  typeof value === 'string' && /^(?:default|[0-9a-f]{8})$/.test(value);
type Given = { id?: string; label?: string; replace?: string };
/** What each call may say beside its round. Any other field is refused. */
const FIELDS: Record<string, readonly (keyof Given)[]> = {
  'val.enroll': ['label', 'replace'],
  'val.remove': ['id'],
  'val.list': ['id'],
  'val.use': ['id'],
  'val.rename': ['id', 'label'],
};
function givenIn(name: string, value: object): Given | null {
  const { round: _round, ...rest } = value as Record<string, unknown>;
  const allowed: readonly string[] = FIELDS[name] ?? [];
  const isFine = Object.entries(rest).every(
    ([field, one]) =>
      allowed.includes(field) &&
      (field === 'label' ? isKeyName(one) : keyId(one))
  );
  return isFine && !('label' in rest && 'replace' in rest)
    ? (rest as Given)
    : null;
}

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
  const write = [
    ...['val.verify', 'val.enroll', 'val.remove', 'val.list'],
    ...['val.use', 'val.rename'],
  ];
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
        const list = valid() && !signal.aborted ? service.keys(session) : null;
        if (!list) return invalid;
        if (status === 'damaged' || status === 'unavailable')
          return ok({ on, saved, round, ...list, problem: status });
        if (status !== 'present' && status !== 'absent') return invalid;
        const present = status === 'present';
        const connected = on && present && !!known(session, generation);
        return ok(
          on || present
            ? { on, saved: present, connected, round, ...list }
            : null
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
      const given = givenIn(name, value);
      const list = service.keys(session);
      if (!given || !list) return invalid;
      const { replace, label } = given;
      /** The key that this is about. Without a name for it, the one in use. */
      const which = replace ?? given.id ?? list.active;
      const isThere = list.keys.some((key) => key.id === which);
      /** No two keys may have the same name on the page. */
      const isTaken = list.keys.some(
        (key) =>
          key.id !== given.id &&
          key.label.toLocaleLowerCase() === label?.toLocaleLowerCase()
      );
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
          const key = list.keys.find((one) => one.id === which);
          if (!key) return invalid;
          const others = list.keys.map((one) => one.label);
          const question = {
            kind: 'remove',
            label: key.label,
            others,
            isUsed: key.id === list.active,
          } as const;
          if (!(await service.confirm(question, signal)))
            return ok({ kind: 'cancelled' });
          if (!valid() || signal.aborted) return invalid;
          if (key.id === list.active) {
            catalogue = undefined;
            answering?.abort();
          }
          const removed = await gate.remove(round, key.id).catch(() => false);
          changed();
          return ok({
            kind: removed ? 'done' : 'remove-failed',
          });
        }
        if (!on || !gate.mayUse() || !service.permitted()) return invalid;
        if (name === 'val.use' || name === 'val.rename') {
          if (!given.id || !isThere) return invalid;
          if (name === 'val.rename') {
            if (label === undefined) return invalid;
            if (isTaken) return ok({ kind: 'name-taken' });
            const isDone = service.rename(session, given.id, label);
            changed();
            return ok({ kind: isDone ? 'done' : 'failed' });
          }
          const isDone = service.use(session, given.id);
          // What is on its way belongs to the key that was used before.
          answering?.abort();
          catalogue = undefined;
          const connected = !!known(session, service.generation());
          changed();
          return ok(isDone ? { kind: 'done', connected } : { kind: 'failed' });
        }
        if (name === 'val.enroll') {
          if (replace !== undefined && !isThere) return invalid;
          if (label !== undefined && isTaken) return ok({ kind: 'name-taken' });
          const current = () =>
            valid() && gate.mayUse() && service.permitted() && !signal.aborted;
          // Require a fresh read even after a lost page reply, reload or restart.
          const status = await service.readKeyStatus(session, signal, replace);
          // One more key can be added beside one that can't be read.
          if (status === 'unavailable') return ok({ kind: 'save-keychain' });
          if (status === 'damaged' && (replace !== undefined || !saved))
            return ok({ kind: 'key-error' });
          const isAsBefore =
            replace !== undefined || saved
              ? status === 'present' || status === 'damaged'
              : status === 'absent';
          if (!isAsBefore || !current()) return ok({ kind: 'uncertain' });
          const result = await service.enroll(session, current, signal, {
            ...(replace !== undefined && { replace }),
            ...(label !== undefined && { label }),
          });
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
        if (!saved || !isThere || which === null) return invalid;
        const isUsed = which === list.active;
        const action: ValOperation = {
          kind: 'models',
          ...(!isUsed && { key: which }),
        };
        const still = () => !signal.aborted && valid() && service.permitted();
        const proof = await gate.approve(action, generation, still);
        if (!proof || !still()) return ok({ kind: 'cancelled' });
        if (isUsed) catalogue = undefined;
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
          if (isUsed) catalogue = { session, generation, ids: [...reply.ids] };
          service.keepModels?.(session, reply.ids, which);
          changed();
          return ok({ kind: 'done' });
        }
        if (reply.kind === 'refused') {
          if (reply.code === 'access' && isUsed) refused(session);
          else if (reply.code === 'access')
            service.keepModels?.(session, [], which);
          return ok({ kind: 'refused', code: reply.code });
        }
        if (reply.kind === 'not sent' || reply.kind === 'failed')
          return ok(reply);
        return ok({ kind: 'failed', why: 'unclear' });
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
      const before = gate.context();
      const old = before && service?.keys(before.session)?.keys;
      const answer = await table.run(name, value, current, page);
      if (name !== 'val.enroll' || !answer.ok) return answer;
      const reply = answer.value as ValReply;
      const state = gate.context();
      if (reply.kind !== 'done' || !current() || !state?.saved) return answer;
      // The window said that the key goes to Val for its models. A no from
      // there takes nothing back: the key is saved.
      const { round, session } = state;
      const now = service?.keys(session);
      const made = now?.keys.find(
        ({ id }) => !old?.some((one) => one.id === id)
      );
      const { replace } = value as Given;
      const id = replace ?? made?.id;
      if (!id) return answer;
      const listed = await table.run('val.list', { round, id }, current, page);
      const said = listed.ok ? valAnswer(listed.value as ValReply) : null;
      return ok({
        kind: 'done',
        ...(said && { answer: said }),
        connected: chat.models().length > 0,
      });
    },
  };
}
