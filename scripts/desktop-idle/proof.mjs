// Evidence rules independent of the hosted Mac and the signed app.
import { PUBLIC, RELEASE, SUCCESSOR } from '../desktop-stable/contract.mjs';

export const HOLD_MS = 125_000;
export const QUIET_MS = 60_000;
export const SOURCE = '01f67b744e4dcb198e8fdcba5f8e54cc2fa4988b';

export function quiet(seconds, requiredMs) {
  return (
    Number.isFinite(seconds) &&
    Number.isFinite(requiredMs) &&
    requiredMs >= QUIET_MS &&
    seconds * 1000 >= requiredMs
  );
}

export function supports(env) {
  return (
    env.UPDATE_FROM === RELEASE.version &&
    env.RELEASE_SOURCE_SHA === SOURCE &&
    ['draft', 'answer', 'clean'].includes(env.IDLE_CASE)
  );
}

export function matches(info, expected) {
  return (
    info?.CFBundleIdentifier === PUBLIC.id &&
    info.CFBundleShortVersionString === expected.version &&
    info.CFBundleVersion === expected.build
  );
}

const pid = (value) => Number.isSafeInteger(value) && value > 1;

export function stayed(original, current, info) {
  return pid(original) && original === current && matches(info, RELEASE);
}

export function restarted(original, current, info, installing) {
  return (
    pid(original) &&
    pid(current) &&
    original !== current &&
    installing === false &&
    matches(info, SUCCESSOR)
  );
}

const empty = (list) => Array.isArray(list) && list.length === 0;
export const unsent = (chats, answers) => empty(chats) && empty(answers);

// longAnswer uses the signed engine with a loopback model. Identify the
// particular question and run, not just a busy engine or a waiting request.
const QUESTION = 'How much rice is in stock?';
const ANSWER = 'We have 12 kilos of rice.';
const id = (value) => typeof value === 'string' && value.trim().length > 0;

function answerIn(list, state) {
  if (!Array.isArray(list) || list.length !== 1) return null;
  const one = list[0];
  if (
    one?.state !== state ||
    !id(one.chat) ||
    !id(one.run) ||
    one.question !== QUESTION ||
    one.provider !== 'ollama' ||
    one.model !== 'made-up:1b'
  )
    return null;
  return { chat: one.chat, run: one.run };
}

export const writing = (list) => answerIn(list, 'writing');

export function continues(original, list) {
  const one = writing(list);
  return !!one && original?.chat === one.chat && original.run === one.run;
}

export function completed(original, list, detail) {
  const done = answerIn(list, 'done');
  const turns = detail?.turns;
  return (
    !!done &&
    original?.chat === done.chat &&
    original.run === done.run &&
    detail?.thread?.id === original.chat &&
    Array.isArray(turns) &&
    turns.length === 1 &&
    turns[0]?.question === QUESTION &&
    turns[0].answer === ANSWER
  );
}

// An unreadable interval must not be counted as time protected by the app.
export async function observe(probe, now, sleep) {
  await probe();
  const start = now();
  if (!Number.isFinite(start)) throw new Error('Missing clock');
  let previous = start;
  do {
    await sleep(2_000);
    await probe();
    const next = now();
    if (!Number.isFinite(next) || next <= previous || next - previous > 10_000)
      throw new Error('Observation gap');
    previous = next;
  } while (previous - start < HOLD_MS);
}
