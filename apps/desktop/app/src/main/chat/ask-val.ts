import { randomUUID } from 'node:crypto';
import { isPlainMessage, recent } from '../../shared/val/conversation.ts';
import type { ValChat } from '../val/actions.ts';
import { beginOwnAnswer } from '../engine/answers.ts';
import type { Call, Change, Get } from './call.ts';
import { Failed, shaped } from './engine.ts';
import type { ChatHost } from './host.ts';
import type { createReaders } from './readers.ts';
import type { ValRuns } from './val-runs.ts';
import { answers, type CurrentQuestion, type openChat } from './values.ts';
import { maySendToVal, type Question } from './words.ts';

/** How Chat names RMIT Val among the services. The engine doesn't know it. */
export const VAL = 'rmit-val';

const MB = 1_024 * 1_024;
/** As many as the engine keeps in one chat. */
const TURNS = 300;

/** Everything that a question to Val needs of Chat. */
export type ValAsks = {
  val: ValChat;
  runs: ValRuns;
  host: ChatHost;
  get: Get;
  change: Change;
  /** The engine of now, for an answer that comes after a restart of it. */
  engineNow(): Call['engine'];
  readers: ReturnType<typeof createReaders>;
  /** Asks the person. It throws after a no, and if something has changed. */
  confirm(call: Call, question: Question): Promise<void>;
  /** The chat as it is now. */
  readChat(call: Call, chat: string): Promise<Opened>;
};
type Opened = ReturnType<typeof openChat>;

/**
 * One question to RMIT Val, from the chat that the person sees. Val gets the
 * question and what was asked of Val itself before it in this chat: no file, no
 * record, and nothing that another model was asked or has answered.
 */
export async function askVal(
  asks: ValAsks,
  call: Call,
  input: CurrentQuestion,
  opened: Opened,
  model: string,
  stillChosen: () => void
) {
  const { val, runs, host, get, change, engineNow, readers } = asks;
  const { chat, question, replace } = input;
  const { project, actor, accounts } = call;
  if (!actor) throw new Failed('cancelled');
  const placeIn = ({ page: { turns } }: Opened) => {
    const at = replace
      ? turns.findIndex(({ id }) => id === replace)
      : turns.length;
    if (at < 0) throw new Failed('stale');
    if (at >= TURNS) throw new Failed('chat_limit');
    if (input.files || turns[at]?.files) throw new Failed('val_files');
    if (!isPlainMessage(question)) throw new Failed('val_text');
    if (!val.models().includes(model)) throw new Failed('place_changed');
    return at;
  };
  placeIn(opened);
  // The page has shown where it goes, but only the page heard this press.
  if (call.isReported) {
    await asks.confirm(call, maySendToVal(host.language, model));
    // Somebody may have changed something while the question was open.
    opened = await asks.readChat(call, chat);
    if (opened.page.seen !== input.seen) throw new Failed('stale');
    stillChosen();
  }
  const at = placeIn(opened);
  const { observed } = opened;
  const { turns } = opened.page;
  const history = recent(
    turns
      .slice(0, at)
      .filter(({ provider }) => provider === VAL)
      .map(({ question, answer }) => ({ question, answer }))
  );
  const free = () => {
    if (runs.isBusy()) throw new Failed('val_busy');
    readers.hasRoom(call, chat);
  };
  free();
  const list = await get(call, '/api/answers', 4 * MB);
  const isAnswering = shaped(() => answers(list)).some(
    (one) =>
      one.chat === chat && (one.state === 'waiting' || one.state === 'writing')
  );
  if (isAnswering) throw new Failed('busy');
  if (!(await host.maySend())) throw new Failed('unprotected');
  call.still();
  if (host.canAsk && !host.canAsk()) throw new Failed('cancelled');
  stillChosen();
  free();

  const ended = beginOwnAnswer(call.engine, project);
  /** The page may be gone by now. The person and the lock may not. */
  const isSamePerson = () =>
    host.isOpen() &&
    host.kept.actor() === actor &&
    host.kept.accounts === accounts;
  const run = randomUUID();
  runs.start({
    ...{ project, chat, run },
    asked: () =>
      isSamePerson()
        ? { question, ...(replace !== undefined && { replace }) }
        : null,
    ask: (stop, text) =>
      val.ask({ model, text: question, history }, isSamePerson, stop, text),
    async keep(answer) {
      const still = () => {
        if (!isSamePerson()) throw new Failed('cancelled');
      };
      still();
      await change(
        { ...call, engine: engineNow(), still },
        {
          method: 'POST',
          path: `/api/chat/${chat}/kept`,
          body: {
            ...{ question, answer, model, latest: observed.latest },
            ...(replace !== undefined && { replace }),
          },
        },
        2 * MB
      );
      if (replace === undefined)
        host.kept.taken(actor, { project, chat }, question, !turns.length);
    },
    ended,
  });
  return readers.followVal(call, chat, run);
}
