import { LUMEN_WORKS } from '../../shared/works-alone.ts';
import { type EngineNow, send } from '../engine/calls.ts';
import { isLocked, onLockNews } from '../lock/state.ts';
import { isQuiet, onChange } from '../offline/gate.ts';

/** How long one word holds, and how often it is said again. */
const HOLDS_S = 90;
const AGAIN_MS = 30_000;
const LOOK_MS = 5_000;
const LIMIT_MS = 5_000;
/** By then the last word is over also in an engine that was slow to hear it. */
const OVER_MS = 2 * HOLDS_S * 1_000;

/** An engine that may have heard that it can work. */
type Heard = {
  /** When it was last told so. */
  at: number;
  /** How often it was told so, and how many of these are still on their way. */
  said: number;
  going: number;
  /** The no is on its way. */
  isStopping: boolean;
};

/**
 * Lets the engine do the background work that the person turned on, for as long
 * as the app is unlocked and online. The engine starts without this word and
 * stops by itself when it isn't said again. A build without background work
 * says nothing.
 */
export function allowWork(
  engine: () => EngineNow | null,
  works: boolean = LUMEN_WORKS,
  now: () => number = Date.now
): () => void {
  if (!works) return () => {};
  const heard = new Map<EngineNow, Heard>();
  /** The one that works now and needs no new word yet. */
  let told: { engine: EngineNow; at: number } | null = null;
  let isOver = false;
  const mayWork = () => !isLocked() && !isQuiet();
  const say = (to: EngineNow, seconds: number) =>
    send(
      to,
      { method: 'POST', path: '/api/desktop/work', body: { seconds } },
      null,
      { sends: 1_024, takes: 1_024 },
      AbortSignal.timeout(LIMIT_MS)
    );
  /** Said at each look until an engine confirms it. A lost answer confirms nothing. */
  const stop = (to: EngineNow, one: Heard) => {
    if (one.isStopping) return;
    one.isStopping = true;
    // A word that is still on its way could arrive after this no.
    const isLast = one.going === 0;
    const { said } = one;
    void say(to, 0)
      .then(
        () => {
          if (isLast && one.said === said) heard.delete(to);
        },
        () => {}
      )
      .finally(() => {
        one.isStopping = false;
      });
  };
  const look = () => {
    if (isOver) return;
    for (const [to, { at }] of heard)
      if (now() - at > OVER_MS) heard.delete(to);
    if (!mayWork()) {
      told = null;
      for (const [to, one] of heard) stop(to, one);
      return;
    }
    const to = engine();
    if (!to || (told?.engine === to && now() - told.at < AGAIN_MS)) return;
    const mine = { engine: to, at: now() };
    told = mine;
    const one = heard.get(to) ?? {
      ...{ at: 0, said: 0, going: 0 },
      isStopping: false,
    };
    one.at = mine.at;
    one.said += 1;
    one.going += 1;
    heard.set(to, one);
    void say(to, HOLDS_S)
      .catch(() => {
        if (told === mine) told = null;
      })
      .finally(() => {
        one.going -= 1;
        // It locked while this was on its way, and may have overtaken the no.
        if (!mayWork()) look();
      });
  };
  const timer = setInterval(look, LOOK_MS);
  timer.unref();
  const stops = [onLockNews(look), onChange(look)];
  look();
  return () => {
    isOver = true;
    clearInterval(timer);
    for (const end of stops) end();
  };
}
