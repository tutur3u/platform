// Evidence rules independent of the hosted Mac and the signed app.
import {
  IDLE_CASES,
  PUBLIC,
  RELEASE,
  SUCCESSOR,
} from '../desktop-stable/contract.mjs';
import { SOURCE } from '../desktop-stable/release-source.mjs';

export const HOLD_MS = 125_000;
export const QUIET_MS = 60_000;

export function quiet(seconds, requiredMs) {
  return (
    Number.isFinite(seconds) &&
    Number.isFinite(requiredMs) &&
    requiredMs >= QUIET_MS &&
    seconds * 1000 >= requiredMs
  );
}

export function supports(env, source = SOURCE) {
  return (
    env.UPDATE_FROM === RELEASE.version &&
    typeof source === 'string' &&
    env.RELEASE_SOURCE_SHA === source &&
    IDLE_CASES.includes(env.IDLE_CASE)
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

export function writing(list) {
  if (!Array.isArray(list) || list.length !== 1) return null;
  const one = list[0];
  if (
    one?.state !== 'writing' ||
    !id(one.chat) ||
    !id(one.run) ||
    one.question !== QUESTION ||
    one.provider !== 'ollama' ||
    one.model !== 'made-up:1b'
  )
    return null;
  return { chat: one.chat, run: one.run };
}

export function continues(original, list) {
  const one = writing(list);
  return !!one && original?.chat === one.chat && original.run === one.run;
}

// On completion the engine clears the question from the notification.
// Only the stored turn can prove both the question and the answer.
export function completionFault(original, list, detail) {
  if (!Array.isArray(list) || !list.length) return 'Missing answer entry';
  if (list.length !== 1) return 'Unexpected answer count';
  const [one] = list;
  if (!id(one?.chat) || one.chat !== original?.chat) return 'Another chat';
  if (!id(one.run) || one.run !== original.run) return 'Another run';
  if (one.state === 'failed') return 'Failed answer';
  if (one.state !== 'done') return 'Unfinished answer';
  if (
    one.question !== '' ||
    one.provider !== 'ollama' ||
    one.model !== 'made-up:1b'
  )
    return 'Changed answer entry';
  if (!detail?.thread) return 'Missing stored chat';
  if (detail.thread.id !== original.chat) return 'Another stored chat';
  const { turns } = detail;
  if (!Array.isArray(turns) || !turns.length) return 'Missing stored turn';
  if (turns.length !== 1) return 'Unexpected stored turn count';
  if (turns[0]?.question !== QUESTION) return 'Changed stored question';
  if (turns[0].answer !== ANSWER) return 'Changed stored answer';
  return null;
}

export function missingChat(path, status) {
  return status === 404 && /^chat\/[^/]+$/u.test(path);
}

export async function finishAnswer(first, held, get, until) {
  await held.end();
  const path = `chat/${encodeURIComponent(first.chat)}`;
  let fault = 'Unfinished answer';
  const result = await until(20, async () => {
    const list = await get('answers');
    const saved = await get(path);
    fault = completionFault(first, list, saved);
    // Only the same answer still being written may need another reading.
    if (continues(first, list)) return false;
    return { detail: fault ? null : saved, fault };
  });
  return result ?? { detail: null, fault };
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
