import type { ValReply } from '../../shared/val/actions.ts';

/** One answer of Val. It goes on when its page closes, like one of the engine. */
type Run = {
  project: string;
  chat: string;
  run: string;
  state: 'waiting' | 'writing' | 'done' | 'failed';
  text: string;
  code?: string;
  readonly asked: ValWork['asked'];
  readonly stop: AbortController;
  isStopped: boolean;
  readonly tell: Set<(event: object) => void>;
};
export type ValWork = {
  project: string;
  chat: string;
  run: string;
  /** What was asked, or null when somebody else is here now. */
  asked(): { question: string; replace?: string } | null;
  ask(stop: AbortSignal, text: (soFar: string) => void): Promise<ValReply>;
  /** Keeps a whole answer in its chat. Throws when that can't be done. */
  keep(answer: string): Promise<void>;
  /** Nothing of it is on its way any more. */
  ended?(): void;
};

/** Ended ones that nobody has looked at yet. */
const UNSEEN = 20;
/** How long to wait before the answer is given to the engine again. */
const AGAIN_MS = [500, 2_000];

const CODES = {
  access: 'val_access',
  filtered: 'val_filtered',
  limited: 'val_limited',
} as const;
const codeOf = (reply: ValReply): string => {
  if (reply.kind === 'refused') return CODES[reply.code];
  if (reply.kind === 'not sent') return 'val_not_sent';
  return reply.kind === 'key-error' ? 'val_key' : 'val_uncertain';
};

/**
 * The answers of RMIT Val. They are written here and not in the engine, which
 * knows nothing of Val and only keeps the finished ones.
 */
export function createValRuns(pauses: readonly number[] = AGAIN_MS) {
  let runs: Run[] = [];
  const isOpen = ({ state }: Run) => state === 'waiting' || state === 'writing';

  const end = (one: Run, code?: string) => {
    if (!isOpen(one)) return;
    one.state = code ? 'failed' : 'done';
    one.code = code;
    const last = code ? { type: 'error', code } : { type: 'done' };
    for (const tell of [...one.tell]) tell(last);
    // What failed may repeat what was deleted. What was kept is in its chat.
    one.text = '';
    const over = runs.filter((other) => !isOpen(other)).slice(0, -UNSEEN);
    runs = runs.filter((other) => !over.includes(other));
  };
  const write = (one: Run, soFar: string) => {
    if (!isOpen(one) || one.stop.signal.aborted) return;
    const text = soFar.slice(one.text.length);
    if (!text) return;
    one.state = 'writing';
    one.text = soFar;
    for (const tell of one.tell) tell({ type: 'delta', text });
  };
  const keep = async (one: Run, work: ValWork, answer: string) => {
    for (const pause of [...pauses, null]) {
      if (one.stop.signal.aborted) throw new Error('Stopped');
      try {
        return await work.keep(answer);
      } catch (error) {
        if (pause === null) throw error;
        await new Promise((resolve) => setTimeout(resolve, pause));
      }
    }
  };
  const work = async (one: Run, given: ValWork) => {
    let reply: ValReply;
    try {
      reply = await given.ask(one.stop.signal, (text) => write(one, text));
    } catch {
      reply = { kind: 'uncertain' };
    }
    if (one.isStopped) return end(one, 'cancelled');
    if (reply.kind !== 'text') return end(one, codeOf(reply));
    write(one, reply.text);
    try {
      await keep(one, given, reply.text);
      end(one);
    } catch {
      end(one, one.isStopped ? 'cancelled' : 'val_not_kept');
    }
  };
  const find = (project: string, chat: string, run?: string) =>
    runs.find(
      (one) =>
        one.project === project &&
        one.chat === chat &&
        (run === undefined || one.run === run)
    );
  const stop = (one: Run | undefined) => {
    if (!one || !isOpen(one)) return;
    one.isStopped = true;
    one.stop.abort();
  };

  return {
    /** Val writes one answer at a time, whichever chat it is for. */
    isBusy: () => runs.some(isOpen),
    /** Whether one is on its way for this chat. */
    isWriting(project: string, chat: string) {
      const one = find(project, chat);
      return Boolean(one && isOpen(one));
    },
    has: (project: string, chat: string, run: string) =>
      Boolean(find(project, chat, run)),
    start(given: ValWork) {
      const { project, chat, run } = given;
      runs = runs.filter((one) => one.project !== project || one.chat !== chat);
      const one: Run = {
        ...{ project, chat, run, state: 'waiting', text: '' },
        asked: given.asked,
        ...{ stop: new AbortController(), isStopped: false, tell: new Set() },
      };
      runs.push(one);
      void work(one, given).finally(() => given.ended?.());
    },
    /** The same lines as those of the engine, from what there is so far. */
    follow(
      project: string,
      chat: string,
      run: string
    ): ReadableStream<Uint8Array> | null {
      const one = find(project, chat, run);
      if (!one) return null;
      const encoder = new TextEncoder();
      let leave = () => {};
      return new ReadableStream<Uint8Array>({
        start(controller) {
          const tell = (event: { type?: string }) => {
            controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
            if (event.type !== 'done' && event.type !== 'error') return;
            leave();
            controller.close();
          };
          leave = () => void one.tell.delete(tell);
          if (one.state === 'failed')
            return tell({ type: 'error', code: one.code } as object);
          if (one.state === 'done') return tell({ type: 'done' });
          one.tell.add(tell);
          tell({
            type: 'joined',
            waiting: one.state === 'waiting',
            far: { text: one.text },
          } as object);
        },
        cancel: () => leave(),
      });
    },
    /** With the question while it isn't in the chat, for a page that was loaded again. */
    list: (project: string) =>
      runs
        .filter((one) => one.project === project)
        .map(({ chat, run, state, asked }) => ({
          ...{ chat, run, state },
          ...(state !== 'done' && asked()),
        })),
    stop: (project: string, chat: string, run: string) =>
      stop(find(project, chat, run)),
    /** Somebody has read the end, so it isn't news any more. */
    seen(project: string, chat: string) {
      runs = runs.filter(
        (one) => one.project !== project || one.chat !== chat || isOpen(one)
      );
    },
    /** The chat is deleted. An answer that comes now stays nowhere. */
    drop(project: string, chat: string) {
      const one = find(project, chat);
      stop(one);
      runs = runs.filter((other) => other !== one);
    },
  };
}
export type ValRuns = ReturnType<typeof createValRuns>;
