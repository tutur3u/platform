import { canCheck, matches } from './pattern';
import { ANSWER_LIMIT } from './text-limit';
import { getNextSectionTarget, getReachableQuestionIds } from './web/branching';
import { getRuntimeProgressStats } from './web/runtime-progress';
import { buildSectionSteps } from './web/step-plan';
import { isAnswered } from './web/step-validation';
import type {
  FormAnswerValue,
  FormDefinition,
  FormDefinitionQuestion,
} from './web/types';
import { validateQuestionValue } from './web/validation';

/**
 * Trying a form out. This lives in the memory of the open page and nowhere
 * else: there is no call that keeps or sends an answer, so none can be taken
 * for a real one later.
 */
export type Answers = Record<string, FormAnswerValue>;
interface Place {
  section: string;
  step: number;
}
export type Wrong = 'required' | 'value' | 'long';
export interface TryOut {
  stage: 'welcome' | 'questions' | 'done';
  places: Place[];
  answers: Answers;
  wrong: Record<string, Wrong>;
}

export function begin(form: FormDefinition): TryOut {
  const first = form.sections[0];
  return {
    stage: form.settings.welcomeEnabled ? 'welcome' : 'questions',
    places: first ? [{ section: first.id, step: 0 }] : [],
    answers: {},
    wrong: {},
  };
}

const stepsOf = (form: FormDefinition, section: string) =>
  buildSectionSteps(
    form.sections.find(({ id }) => id === section),
    form.settings.displayMode
  );
export function screenOf(form: FormDefinition, { places }: TryOut) {
  const place = places.at(-1);
  if (!place) return null;
  const steps = stepsOf(form, place.section);
  const step = steps[place.step];
  const section = form.sections.find(({ id }) => id === place.section);
  return section && step
    ? {
        section,
        step,
        isFirstOfSection: place.step === 0,
        isLastOfSection: place.step === steps.length - 1,
      }
    : null;
}

export function wrongWith(
  question: FormDefinitionQuestion,
  answers: Answers
): Wrong | null {
  const value = answers[question.id];
  if (typeof value === 'string' && value.length > ANSWER_LIMIT) return 'long';
  if (!isAnswered(value)) return question.required ? 'required' : null;
  const pattern = patternOf(question);
  // The web app's check runs a pattern in the browser, which a slow one can freeze. So it goes without.
  const settings = { ...question.settings, validationPattern: null };
  if (!validateQuestionValue(value, settings, question.type).valid)
    return 'value';
  return pattern && matches(pattern, String(value).trim()) === false
    ? 'value'
    : null;
}
/** The pattern that answers must fit, if there is one. */
const patternOf = ({ settings }: FormDefinitionQuestion) =>
  settings.validationMode === 'regex' ? settings.validationPattern : null;
/** Such an answer is let through, and the page says so. */
export function isUnchecked(
  question: FormDefinitionQuestion,
  value: FormAnswerValue | undefined
) {
  const pattern = patternOf(question);
  return Boolean(pattern) && !canCheck(pattern!, String(value ?? '').trim());
}

export function answer(
  state: TryOut,
  question: string,
  value: FormAnswerValue
): TryOut {
  const { [question]: _, ...wrong } = state.wrong;
  return { ...state, answers: { ...state.answers, [question]: value }, wrong };
}

export const canGoBack = ({ stage, places }: TryOut) =>
  stage === 'questions' && places.length > 1;
export const back = (state: TryOut): TryOut =>
  canGoBack(state)
    ? { ...state, places: state.places.slice(0, -1), wrong: {} }
    : state;

export function next(form: FormDefinition, state: TryOut): TryOut {
  if (state.stage === 'welcome') return { ...state, stage: 'questions' };
  const screen = screenOf(form, state);
  if (state.stage === 'done' || !screen) return state;
  const answerable = new Set(screen.step.answerableQuestionIds);
  const wrong = Object.fromEntries(
    screen.step.questions
      .filter(({ id }) => answerable.has(id))
      .flatMap((question) => {
        const why = wrongWith(question, state.answers);
        return why ? [[question.id, why]] : [];
      })
  );
  if (Object.keys(wrong).length) return { ...state, wrong };
  const place = state.places.at(-1)!;
  const go = (to: Place): TryOut => ({
    ...state,
    places: [...state.places, to],
    wrong: {},
  });
  if (!screen.isLastOfSection) return go({ ...place, step: place.step + 1 });
  const target = getNextSectionTarget(form, place.section, state.answers);
  if (
    target.type !== 'submit' &&
    target.targetSectionId &&
    form.sections.some(({ id }) => id === target.targetSectionId)
  )
    return go({ section: target.targetSectionId, step: 0 });
  // An answer changed on the way back can open a part that nobody has seen yet.
  const reachable = new Set(getReachableQuestionIds(form, state.answers));
  for (const section of form.sections) {
    for (const [step, { questions }] of stepsOf(form, section.id).entries()) {
      const missed = questions.find(
        (question) =>
          reachable.has(question.id) && wrongWith(question, state.answers)
      );
      if (missed)
        return {
          ...go({ section: section.id, step }),
          wrong: { [missed.id]: wrongWith(missed, state.answers)! },
        };
    }
  }
  return { ...state, stage: 'done', wrong: {} };
}

/** Whether "Next" ends the form, with the answers as they are now. */
export function endsHere(form: FormDefinition, state: TryOut) {
  const screen = screenOf(form, state);
  return (
    Boolean(screen?.isLastOfSection) &&
    getNextSectionTarget(form, screen!.section.id, state.answers).type ===
      'submit'
  );
}
export const progressOf = (form: FormDefinition, { places, answers }: TryOut) =>
  getRuntimeProgressStats(
    form,
    answers,
    places.map(({ section }) => section),
    places.at(-1)?.section ?? ''
  );
