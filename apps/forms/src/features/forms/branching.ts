import {
  isAnswerableQuestionType,
  isFixedChoiceQuestionType,
} from './block-utils';
import { normalizeMarkdownForComparison } from './content';
import type { PublishedFormDefinition } from './published-schema';
import type { FormDefinition } from './types';

type BranchingForm = Pick<
  FormDefinition | PublishedFormDefinition,
  'sections' | 'logicRules'
>;

export function normalizeAnswer(value: unknown): string[] {
  if (typeof value === 'string') {
    return value.trim() ? [value.trim()] : [];
  }

  if (typeof value === 'number') {
    return [String(value)];
  }

  if (Array.isArray(value)) {
    return value
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim())
      .filter(Boolean);
  }

  return [];
}

export function matchesRule(
  operator: 'equals' | 'not_equals' | 'contains',
  comparisonValue: string,
  answer: unknown
): boolean {
  const normalizedAnswer = normalizeAnswer(answer);
  const normalizedComparison = comparisonValue.trim();

  if (!normalizedComparison) {
    return false;
  }

  switch (operator) {
    case 'equals':
      return normalizedAnswer.some((value) => value === normalizedComparison);
    case 'not_equals':
      return normalizedAnswer.length > 0
        ? normalizedAnswer.every((value) => value !== normalizedComparison)
        : false;
    case 'contains':
      return normalizedAnswer.some((value) =>
        value.toLowerCase().includes(normalizedComparison.toLowerCase())
      );
  }
}

export function getOrderedSections<
  Sections extends BranchingForm['sections'],
>(form: { sections: Sections }): Sections {
  return form.sections;
}

/** `matchesRule` in Meet's `respondent-flow.ts` must decide the same. */
function ruleMatches(
  rule: BranchingForm['logicRules'][number],
  answers: Record<string, unknown>,
  questionMap: Map<
    string,
    BranchingForm['sections'][number]['questions'][number]
  >
): boolean {
  const sourceQuestionId = rule.sourceQuestionId ?? null;
  const comparisonValue = (rule.comparisonValue ?? '').trim();

  if (!sourceQuestionId?.trim()) {
    return true;
  }

  if (!comparisonValue) return false;

  const sourceQuestion = questionMap.get(sourceQuestionId);
  const isFixedChoice =
    !!sourceQuestion && isFixedChoiceQuestionType(sourceQuestion.type);
  // Any other question is answered with text, even if it has options left from
  // an earlier type.
  const options = isFixedChoice ? sourceQuestion.options : [];
  // A value names one option. Only a rule that stores a label instead of a
  // value is resolved by label.
  const labelledOption = options.some(({ value }) => value === comparisonValue)
    ? undefined
    : options.find(
        (option) =>
          normalizeMarkdownForComparison(option.label) ===
          normalizeMarkdownForComparison(comparisonValue)
      );
  // Part of a value can belong to another option, such as "b" in "b-2".
  const operator =
    rule.operator === 'contains' && isFixedChoice ? 'equals' : rule.operator;

  return matchesRule(
    operator,
    labelledOption?.value || comparisonValue,
    answers[sourceQuestionId]
  );
}

export function getNextSectionTarget(
  form: BranchingForm,
  currentSectionId: string,
  answers: Record<string, unknown>
): { type: 'next' | 'section' | 'submit'; targetSectionId?: string } {
  const sections = getOrderedSections(form);
  const currentIndex = sections.findIndex(
    (section) => section.id === currentSectionId
  );

  if (currentIndex === -1) {
    return { type: 'submit' };
  }

  const questionIds = new Set(
    sections[currentIndex]?.questions.map((question) => question.id)
  );
  const questionMap = new Map(
    form.sections.flatMap((section) =>
      section.questions.map((question) => [question.id, question] as const)
    )
  );

  const sectionEndRules = form.logicRules.filter(
    (rule) =>
      (rule.triggerType ?? 'question') === 'section_end' &&
      (rule.sourceSectionId ?? '').trim() === currentSectionId
  );
  const matchingSectionEndRule = sectionEndRules.find((rule) =>
    ruleMatches(rule, answers, questionMap)
  );

  if (matchingSectionEndRule) {
    if (matchingSectionEndRule.actionType === 'submit') {
      return { type: 'submit' };
    }

    if (matchingSectionEndRule.targetSectionId) {
      return {
        type: 'section',
        targetSectionId: matchingSectionEndRule.targetSectionId,
      };
    }
  }

  const questionBasedRules = form.logicRules.filter(
    (rule) =>
      (rule.triggerType ?? 'question') === 'question' &&
      rule.sourceQuestionId &&
      questionIds.has(rule.sourceQuestionId)
  );
  const matchingQuestionRule = questionBasedRules.find((rule) =>
    ruleMatches(rule, answers, questionMap)
  );

  if (matchingQuestionRule) {
    if (matchingQuestionRule.actionType === 'submit') {
      return { type: 'submit' };
    }

    if (matchingQuestionRule.targetSectionId) {
      return {
        type: 'section',
        targetSectionId: matchingQuestionRule.targetSectionId,
      };
    }
  }

  const nextSection = sections[currentIndex + 1];
  return nextSection
    ? { type: 'next', targetSectionId: nextSection.id }
    : { type: 'submit' };
}

export function getReachableSectionIds(
  form: BranchingForm,
  answers: Record<string, unknown>
): string[] {
  const sections = getOrderedSections(form);

  if (sections.length === 0) {
    return [];
  }

  const reachable = new Set<string>();
  let currentSection = sections[0];
  let safety = 0;

  while (currentSection && safety < sections.length + 8) {
    reachable.add(currentSection.id);
    const target = getNextSectionTarget(form, currentSection.id, answers);

    if (target.type === 'submit') {
      break;
    }

    currentSection = sections.find(
      (section) => section.id === target.targetSectionId
    );
    safety += 1;
  }

  return sections
    .filter((section) => reachable.has(section.id))
    .map((section) => section.id);
}

export function getReachableQuestionIds(
  form: BranchingForm,
  answers: Record<string, unknown>
): string[] {
  const reachableSections = new Set(getReachableSectionIds(form, answers));

  return form.sections
    .filter((section) => reachableSections.has(section.id))
    .flatMap((section) =>
      section.questions
        .filter(
          ({ type }) =>
            type === 'matrix' ||
            type === 'file_upload' ||
            isAnswerableQuestionType(type)
        )
        .map((question) => question.id)
    );
}

export function getPlannedSectionIds(
  form: BranchingForm,
  currentSectionId: string,
  answers: Record<string, unknown>,
  visitedSectionIds: string[]
): string[] {
  const sections = getOrderedSections(form);
  const route = visitedSectionIds.filter((sectionId, index, current) => {
    return current.indexOf(sectionId) === index;
  });
  const currentIndex = route.indexOf(currentSectionId);

  if (currentIndex === -1 && currentSectionId) {
    route.push(currentSectionId);
  }

  let cursorSectionId =
    currentSectionId || route.at(-1) || sections[0]?.id || '';
  const seen = new Set(route);
  let safety = 0;

  while (cursorSectionId && safety < sections.length + 8) {
    const target = getNextSectionTarget(form, cursorSectionId, answers);
    if (target.type === 'submit' || !target.targetSectionId) {
      break;
    }

    if (!seen.has(target.targetSectionId)) {
      route.push(target.targetSectionId);
      seen.add(target.targetSectionId);
    }

    cursorSectionId = target.targetSectionId;
    safety += 1;
  }

  return route;
}
