/**
 * Only native Chat can submit questions to this fresh, private engine.
 * Track the session object, never a page, visible chat, question or account.
 * A missing record means the caller cannot prove exclusive ownership.
 */
type Activity = {
  pending: number;
  active: number;
  uncertain: boolean;
  projects: Set<string>;
};
const sessions = new WeakMap<object, Activity>();

export function nativeSession(engine: object) {
  sessions.set(engine, {
    pending: 0,
    active: 0,
    uncertain: false,
    projects: new Set(),
  });
}

export function knownIdle(engine: object): boolean {
  const state = sessions.get(engine);
  return !!state && !state.pending && !state.active && !state.uncertain;
}

export function sending(engine: object): boolean {
  return !!sessions.get(engine)?.pending;
}

/** Register before the POST. A disconnected reader does not end an answer. */
export function beginAnswer(engine: object, project: string) {
  const state = sessions.get(engine);
  if (!state) return;
  state.projects.add(project);
  state.pending++;
  let phase: 'pending' | 'active' | 'ended' = 'pending';
  return {
    accepted() {
      if (phase !== 'pending') return;
      state.pending--;
      state.active++;
      phase = 'active';
    },
    failed(declined: boolean) {
      if (phase !== 'pending') return;
      state.pending--;
      if (!declined) state.uncertain = true;
      phase = 'ended';
    },
    finished() {
      if (phase !== 'active') return;
      state.active--;
      phase = 'ended';
    },
  };
}

/** Answers that the app itself is writing. The engine knows nothing of them. */
let own = 0;
export const isWritingOwn = () => own > 0;

/** Registers one of them. Calling the result says that it ended. */
export function beginOwnAnswer(engine: object, project: string) {
  const answer = beginAnswer(engine, project);
  answer?.accepted();
  own++;
  let hasEnded = false;
  return () => {
    if (hasEnded) return;
    hasEnded = true;
    own--;
    answer?.finished();
  };
}

/** A different workspace must never supply the all-clear. */
export function answerProjects(engine: object): (string | null)[] {
  const projects = sessions.get(engine)?.projects;
  return projects?.size ? [...projects] : [null];
}
