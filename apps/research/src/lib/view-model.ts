/**
 * Typed view-models for Research screens. The adapter fills a
 * `ProjectSnapshot`; screens only read the derived models below, so the data
 * source can change without touching UI.
 */

export interface ResearchProject {
  id: string;
  name: string;
  /** Localized by the UI when absent from data. */
  description: string | null;
}

export type IdeaStrength = 'strong' | 'possible' | 'gap';

export interface ProjectIdea {
  id: string;
  title: string;
  detail: string;
  strength: IdeaStrength;
}

export interface ProjectQuality {
  /** Facts it gets right, out of 100. */
  rightPer100: number;
  /** Change against last week, in points; null when there is no history. */
  weeklyChange: number | null;
  /** Plain-language note on where it struggles most. */
  weakestNote: string | null;
}

export interface ProjectSnapshot {
  project: ResearchProject;
  filesAdded: number;
  /** Share of added files read so far, 0-100. */
  readPercent: number;
  readMinutesLeft: number | null;
  factsWaiting: number;
  ideasTotal: number;
  ideas: ProjectIdea[];
  quality: ProjectQuality | null;
}

export type JourneyState = 'done' | 'now' | 'you' | 'todo';

export type NextStep =
  | { kind: 'add-data'; minutes: number }
  | { kind: 'wait'; minutes: number }
  | { kind: 'review'; count: number; minutes: number }
  | { kind: 'explore'; count: number; minutes: number };

export interface ProjectHomeViewModel {
  project: ResearchProject;
  nextStep: NextStep;
  journey: {
    add: { state: JourneyState; files: number };
    read: { state: JourneyState; percent: number; minutesLeft: number | null };
    check: { state: JourneyState; waiting: number };
    explore: { state: JourneyState; ideas: number };
  };
  ideas: ProjectIdea[];
  ideasTotal: number;
  quality: ProjectQuality | null;
}

/** Seconds a reviewer spends per fact, used for the time estimate. */
export const SECONDS_PER_FACT = 4;
/** Ideas shown on Home before "See all". */
export const HOME_IDEA_LIMIT = 3;
const ADD_DATA_MINUTES = 5;
const EXPLORE_MINUTES_PER_IDEA = 1;

const clampPercent = (value: number) =>
  Math.min(100, Math.max(0, Math.round(Number.isFinite(value) ? value : 0)));
const atLeastZero = (value: number) =>
  Math.max(0, Math.floor(Number.isFinite(value) ? value : 0));

export function reviewMinutes(facts: number): number {
  return Math.max(1, Math.round((atLeastZero(facts) * SECONDS_PER_FACT) / 60));
}

interface HomeProgress {
  files: number;
  percent: number;
  reading: boolean;
  minutesLeft: number | null;
  waiting: number;
  ideas: number;
}

function homeSteps({
  files,
  percent,
  reading,
  minutesLeft,
  waiting,
  ideas,
}: HomeProgress): Pick<ProjectHomeViewModel, 'nextStep' | 'journey'> {
  const nextStep: NextStep =
    files === 0
      ? { kind: 'add-data', minutes: ADD_DATA_MINUTES }
      : waiting > 0
        ? { kind: 'review', count: waiting, minutes: reviewMinutes(waiting) }
        : reading
          ? { kind: 'wait', minutes: minutesLeft ?? 1 }
          : {
              kind: 'explore',
              count: ideas,
              minutes: Math.max(1, ideas * EXPLORE_MINUTES_PER_IDEA),
            };
  return {
    nextStep,
    journey: {
      add: { state: files > 0 ? 'done' : 'you', files },
      read: {
        state: files === 0 ? 'todo' : reading ? 'now' : 'done',
        percent,
        minutesLeft,
      },
      check: {
        state: waiting > 0 ? 'you' : files > 0 && !reading ? 'done' : 'todo',
        waiting,
      },
      explore: {
        state: ideas > 0 && waiting === 0 && !reading ? 'you' : 'todo',
        ideas,
      },
    },
  };
}

/** Derives the Home screen: one next step and four plain journey steps. */
export function buildHomeViewModel(
  snapshot: ProjectSnapshot
): ProjectHomeViewModel {
  const files = atLeastZero(snapshot.filesAdded);
  const percent = files === 0 ? 0 : clampPercent(snapshot.readPercent);
  const ideas = atLeastZero(snapshot.ideasTotal);
  const reading = files > 0 && percent < 100;
  const minutesLeft =
    reading && snapshot.readMinutesLeft !== null
      ? Math.max(1, atLeastZero(snapshot.readMinutesLeft))
      : null;

  return {
    project: snapshot.project,
    ...homeSteps({
      files,
      percent,
      reading,
      minutesLeft,
      waiting: atLeastZero(snapshot.factsWaiting),
      ideas,
    }),
    ideas: snapshot.ideas.slice(0, HOME_IDEA_LIMIT),
    ideasTotal: Math.max(ideas, snapshot.ideas.length),
    quality: snapshot.quality
      ? {
          ...snapshot.quality,
          rightPer100: clampPercent(snapshot.quality.rightPer100),
        }
      : null,
  };
}

/**
 * Home with the waiting count from the review queue, the same source the
 * Review page and the project navigation read, so every surface agrees.
 */
export function withReviewWaiting(
  home: ProjectHomeViewModel,
  waiting: number
): ProjectHomeViewModel {
  const { add, read, explore } = home.journey;
  return {
    ...home,
    ...homeSteps({
      files: add.files,
      percent: read.percent,
      reading: read.state === 'now',
      minutesLeft: read.minutesLeft,
      waiting: atLeastZero(waiting),
      ideas: explore.ideas,
    }),
  };
}
