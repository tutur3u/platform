import { z } from 'zod';
import { isOptionListQuestionType } from './web/block-utils';
import { createOptionValue } from './web/option-values';
import {
  createDefaultFormStudioInput,
  FORM_EXPORT_FORMAT_VERSION,
  type FormStudioInput,
  formExportEnvelopeSchema,
  formLogicRuleSchema,
  formOptionSchema,
  formQuestionSchema,
  formSectionSchema,
  formStudioSchema,
} from './web/schema';
import type { FormDefinition } from './web/types';

/**
 * A form while it is being written. It has the shape of the web app, but a
 * title may still be empty and a rule unfinished: a draft is kept as it is.
 */
type Input = FormStudioInput;
type Ided<Value> = Omit<Value, 'id'> & { id: string };
export type Option = Ided<
  Input['sections'][number]['questions'][number]['options'][number]
>;
export type Question = Omit<
  Ided<Input['sections'][number]['questions'][number]>,
  'options'
> & { options: Option[] };
export type Section = Omit<Ided<Input['sections'][number]>, 'questions'> & {
  questions: Question[];
};
export type Rule = Ided<Input['logicRules'][number]>;
export type Draft = Omit<Input, 'sections' | 'logicRules'> & {
  sections: Section[];
  logicRules: Rule[];
};
export type Kind = Question['type'];

/** The number in front of what is kept. A higher one was written by a newer app. */
export const FORMAT = 1;
/** As the store has it, in characters. */
export const LONGEST = 1_000_000;

const id = () => crypto.randomUUID();
const noImage = () => ({ storagePath: '', url: '', alt: '' });

// The web app's own checks, without "must not be empty" and without cutting off spaces.
const text = (most: number) => z.string().max(most);
const loose = formStudioSchema.extend({
  title: text(4_000),
  sections: z
    .array(
      formSectionSchema.extend({
        title: text(2_000).default(''),
        questions: z.array(
          formQuestionSchema.extend({
            title: text(4_000),
            options: z
              .array(formOptionSchema.extend({ label: text(2_000) }))
              .default([]),
          })
        ),
      })
    )
    .min(1),
  logicRules: z
    .array(
      z.object({
        ...formLogicRuleSchema.shape,
        comparisonValue: text(2_000).default(''),
      })
    )
    .default([]),
});

function withIds(form: z.infer<typeof loose>): Draft {
  return {
    ...form,
    sections: form.sections.map((section) => ({
      ...section,
      id: section.id ?? id(),
      questions: section.questions.map((question) => ({
        ...question,
        id: question.id ?? id(),
        options: question.options.map((option) => ({
          ...option,
          id: option.id ?? id(),
        })),
      })),
    })),
    logicRules: form.logicRules.map((rule) => ({
      ...rule,
      id: rule.id ?? id(),
    })),
  };
}

/** Words that a new form starts with, in the person's language. */
export interface Words {
  section: string;
  option: string;
  done: string;
  thanks: string;
  textBlock: string;
  divider: string;
  pageBreak: string;
  npsLow: string;
  npsHigh: string;
}

export function newQuestion(type: Kind, words: Words): Question {
  const count = type === 'ranking' ? 3 : isOptionListQuestionType(type) ? 2 : 0;
  return {
    id: id(),
    type,
    description: '',
    required: false,
    image: noImage(),
    title:
      type === 'rich_text'
        ? words.textBlock
        : type === 'divider'
          ? words.divider
          : type === 'section_break'
            ? words.pageBreak
            : '',
    settings:
      type === 'nps'
        ? { minLabel: words.npsLow, maxLabel: words.npsHigh }
        : type === 'linear_scale'
          ? { scaleMin: 1, scaleMax: 5 }
          : type === 'rating'
            ? { ratingMax: 5 }
            : {},
    options: Array.from({ length: count }, (_, index) =>
      newOption(`${words.option} ${index + 1}`)
    ),
  };
}
export const newOption = (label: string): Option => ({
  id: id(),
  label,
  value: createOptionValue(id()),
  image: noImage(),
});
export const newSection = (title: string, words: Words): Section => ({
  id: id(),
  title,
  description: '',
  image: noImage(),
  questions: [newQuestion('short_text', words)],
});
export function newDraft(words: Words): Draft {
  const { settings, ...form } = createDefaultFormStudioInput();
  return withIds({
    ...form,
    title: '',
    sections: [newSection(words.section, words)],
    settings: {
      ...settings,
      confirmationTitle: words.done,
      confirmationMessage: words.thanks,
    },
  });
}

/** What goes to the store: the title beside everything else. Always a draft, whatever a file said. */
export function toKept({ title, ...form }: Draft): {
  title: string;
  content: string;
} {
  return {
    title,
    content: JSON.stringify({
      format: FORMAT,
      form: { ...form, status: 'draft' },
    }),
  };
}
export type Read =
  | { ok: true; draft: Draft }
  | { ok: false; why: 'newer' | 'broken' };
/** A form that can't be read whole is not opened, so that it isn't written over either. */
export function fromKept({
  title,
  content,
}: {
  title: string;
  content: string;
}): Read {
  let kept: { format?: unknown; form?: unknown } | null;
  try {
    kept = JSON.parse(content);
  } catch {
    return { ok: false, why: 'broken' };
  }
  if (typeof kept?.format !== 'number') return { ok: false, why: 'broken' };
  if (kept.format > FORMAT) return { ok: false, why: 'newer' };
  const form = loose.safeParse({ ...(kept.form as object), title });
  return form.success
    ? { ok: true, draft: withIds(form.data) }
    : { ok: false, why: 'broken' };
}

const questionsOf = (draft: Draft) =>
  draft.sections.flatMap(({ questions }) => questions);
/** Rules whose question, section or choice is gone would send people anywhere, so they go too. */
export function withoutLostRules(draft: Draft): Draft {
  const sections = new Set(draft.sections.map((section) => section.id));
  const questions = new Map(
    questionsOf(draft).map((question) => [question.id, question])
  );
  const keeps = (rule: Rule) => {
    if (rule.targetSectionId && !sections.has(rule.targetSectionId))
      return false;
    if (rule.sourceSectionId && !sections.has(rule.sourceSectionId))
      return false;
    if (!rule.sourceQuestionId) return true;
    const question = questions.get(rule.sourceQuestionId);
    if (!question) return false;
    return (
      !isOptionListQuestionType(question.type) ||
      !rule.comparisonValue ||
      question.options.some(({ value }) => value === rule.comparisonValue)
    );
  };
  const logicRules = draft.logicRules.filter(keeps);
  return logicRules.length === draft.logicRules.length
    ? draft
    : { ...draft, logicRules };
}

export const editSection = (
  draft: Draft,
  sectionId: string,
  change: Partial<Section>
): Draft =>
  withoutLostRules({
    ...draft,
    sections: draft.sections.map((section) =>
      section.id === sectionId ? { ...section, ...change } : section
    ),
  });
export const editQuestion = (
  draft: Draft,
  questionId: string,
  change: Partial<Question>
): Draft =>
  withoutLostRules({
    ...draft,
    sections: draft.sections.map((section) =>
      section.questions.some((question) => question.id === questionId)
        ? {
            ...section,
            questions: section.questions.map((question) =>
              question.id === questionId ? { ...question, ...change } : question
            ),
          }
        : section
    ),
  });
export const editRule = (
  draft: Draft,
  ruleId: string,
  change: Partial<Rule>
): Draft => ({
  ...draft,
  logicRules: draft.logicRules.map((rule) =>
    rule.id === ruleId ? { ...rule, ...change } : rule
  ),
});
export const removeRule = (draft: Draft, ruleId: string): Draft => ({
  ...draft,
  logicRules: draft.logicRules.filter((rule) => rule.id !== ruleId),
});

/** Between kinds with choices these stay, with their values. Otherwise rules on the question lose their meaning. */
export function changeKind(
  draft: Draft,
  question: Question,
  type: Kind,
  words: Words
): Draft {
  if (type === question.type) return draft;
  const fresh = newQuestion(type, words);
  const keeps =
    isOptionListQuestionType(question.type) &&
    isOptionListQuestionType(type) &&
    question.options.length > 0;
  const next = editQuestion(draft, question.id, {
    type,
    settings: fresh.settings,
    options: keeps ? question.options : fresh.options,
    title: question.title || fresh.title,
  });
  return keeps
    ? next
    : {
        ...next,
        logicRules: next.logicRules.filter(
          (rule) => rule.sourceQuestionId !== question.id
        ),
      };
}

export function addQuestion(
  draft: Draft,
  sectionId: string,
  question: Question,
  after?: string
): Draft {
  return editList(draft, sectionId, (questions) => {
    const at = questions.findIndex((one) => one.id === after);
    return at < 0
      ? [...questions, question]
      : questions.toSpliced(at + 1, 0, question);
  });
}
const editList = (
  draft: Draft,
  sectionId: string,
  change: (questions: Question[]) => Question[]
): Draft =>
  withoutLostRules({
    ...draft,
    sections: draft.sections.map((section) =>
      section.id === sectionId
        ? { ...section, questions: change(section.questions) }
        : section
    ),
  });
export const removeQuestion = (
  draft: Draft,
  sectionId: string,
  questionId: string
) =>
  editList(draft, sectionId, (questions) =>
    questions.filter((question) => question.id !== questionId)
  );
export const copyOfQuestion = (question: Question): Question => ({
  ...question,
  id: id(),
  settings: { ...question.settings },
  options: question.options.map((option) => ({ ...option, id: id() })),
});
/** The last section stays: a form has at least one. */
export const removeSection = (draft: Draft, sectionId: string): Draft =>
  draft.sections.length < 2
    ? draft
    : withoutLostRules({
        ...draft,
        sections: draft.sections.filter((section) => section.id !== sectionId),
      });

export function move<Item extends { id: string }>(
  items: Item[],
  itemId: string,
  by: -1 | 1
): Item[] {
  const from = items.findIndex((item) => item.id === itemId);
  const to = from + by;
  if (from < 0 || to < 0 || to >= items.length) return items;
  const next = [...items];
  [next[from], next[to]] = [next[to]!, next[from]!];
  return next;
}
/** At the end of a section a question goes on into the next one. */
export function moveQuestion(
  draft: Draft,
  sectionId: string,
  questionId: string,
  by: -1 | 1
): Draft {
  const at = draft.sections.findIndex((section) => section.id === sectionId);
  const { questions } = draft.sections[at]!;
  const moved = move(questions, questionId, by);
  if (moved !== questions)
    return editSection(draft, sectionId, { questions: moved });
  const question = questions.find((one) => one.id === questionId);
  const other = draft.sections[at + by];
  if (!question || !other) return draft;
  return {
    ...draft,
    sections: draft.sections.map((section) =>
      section.id === sectionId
        ? { ...section, questions: questions.filter((one) => one !== question) }
        : section === other
          ? {
              ...section,
              questions:
                by === 1
                  ? [question, ...section.questions]
                  : [...section.questions, question],
            }
          : section
    ),
  };
}

/** New IDs everywhere, and rules that follow them. For copies and for files. */
export function withNewIds(draft: Draft): Draft {
  const ids = new Map<string, string>();
  const fresh = (old: string) => {
    const made = id();
    ids.set(old, made);
    return made;
  };
  const sections = draft.sections.map((section) => ({
    ...section,
    id: fresh(section.id),
    questions: section.questions.map((question) => ({
      ...question,
      id: fresh(question.id),
      options: question.options.map((option) => ({ ...option, id: id() })),
    })),
  }));
  const now = (old?: string | null) => (old ? (ids.get(old) ?? old) : null);
  const images = Object.entries(draft.theme.sectionImages).map(
    ([old, image]) => [ids.get(old) ?? old, image]
  );
  return {
    ...draft,
    sections,
    theme: { ...draft.theme, sectionImages: Object.fromEntries(images) },
    logicRules: draft.logicRules.map((rule) => ({
      ...rule,
      id: id(),
      sourceQuestionId: now(rule.sourceQuestionId),
      sourceSectionId: now(rule.sourceSectionId),
      targetSectionId: now(rule.targetSectionId),
    })),
  };
}

export type Problem = {
  at: string;
  why:
    | 'title'
    | 'question'
    | 'empty'
    | 'options'
    | 'option'
    | 'pattern'
    | 'range'
    | 'rule'
    | 'other';
};
/** What is missing before anybody could answer the form. `at` is the ID of a question or section, or `form`. */
export function problemsOf(draft: Draft): Problem[] {
  const found: Problem[] = [];
  if (!draft.title.trim()) found.push({ at: 'form', why: 'title' });
  for (const section of draft.sections) {
    if (!section.questions.length) found.push({ at: section.id, why: 'empty' });
    for (const question of section.questions) {
      const at = question.id;
      if (!question.title.trim()) found.push({ at, why: 'question' });
      if (isOptionListQuestionType(question.type)) {
        if (!question.options.length) found.push({ at, why: 'options' });
        else if (question.options.some(({ label }) => !label.trim()))
          found.push({ at, why: 'option' });
      }
      const {
        validationMode,
        validationPattern,
        validationMin,
        validationMax,
        scaleMin,
        scaleMax,
      } = question.settings;
      if (validationMode === 'regex' && !isPattern(validationPattern))
        found.push({ at, why: 'pattern' });
      if (
        validationMin != null &&
        validationMax != null &&
        validationMin > validationMax
      )
        found.push({ at, why: 'range' });
      if (
        question.type === 'linear_scale' &&
        (scaleMin ?? 1) >= (scaleMax ?? 5)
      )
        found.push({ at, why: 'range' });
    }
  }
  const sections = new Set(draft.sections.map((section) => section.id));
  const questions = new Map(
    draft.sections.flatMap((section) =>
      section.questions.map((question) => [question.id, section.id] as const)
    )
  );
  for (const rule of draft.logicRules) {
    const at =
      questions.get(rule.sourceQuestionId ?? '') ??
      rule.sourceSectionId ??
      'form';
    const lost =
      (rule.sourceQuestionId && !questions.has(rule.sourceQuestionId)) ||
      (rule.sourceSectionId && !sections.has(rule.sourceSectionId)) ||
      (rule.actionType !== 'submit' &&
        !sections.has(rule.targetSectionId ?? ''));
    if (lost || !formLogicRuleSchema.safeParse(rule).success)
      found.push({ at: sections.has(at) ? at : 'form', why: 'rule' });
  }
  // The web app has the last word. It must take every form that has no problem here.
  if (!found.length && !formStudioSchema.safeParse(draft).success)
    found.push({ at: 'form', why: 'other' });
  return found;
}
function isPattern(pattern?: string | null) {
  try {
    return Boolean(pattern) && Boolean(new RegExp(pattern!));
  } catch {
    return false;
  }
}

/** The file of the web app's "Export", which Tuturuuu on the web can bring in. Only for a form without problems. */
export function toFile(draft: Draft, now = new Date()): string {
  const file = {
    formatVersion: FORM_EXPORT_FORMAT_VERSION,
    exportedAt: now.toISOString(),
    form: { ...draft, status: 'draft' as const },
  };
  return JSON.stringify(formExportEnvelopeSchema.parse(file), null, 2);
}
/**
 * A form from such a file. The page never shows where a file would send people
 * or answers, so none of that comes in. `leftOut` says whether there was any.
 */
export function fromFile(
  json: string
): { draft: Draft; leftOut: boolean } | null {
  if (json.length > LONGEST) return null;
  let given: unknown;
  try {
    given = JSON.parse(json);
  } catch {
    return null;
  }
  const file = formExportEnvelopeSchema.safeParse(given);
  if (!file.success) return null;
  const draft = withNewIds(withIds(file.data.form));
  const { redirectUrl, notificationEmails, autoCreateTask } = draft.settings;
  const leftOut = Boolean(
    redirectUrl ||
    notificationEmails.length ||
    autoCreateTask.enabled ||
    draft.seo.canonicalUrl
  );
  const taken: Draft = {
    ...draft,
    status: 'draft',
    settings: {
      ...draft.settings,
      redirectUrl: '',
      notificationEmails: [],
      // A list of tasks exists only where the file comes from.
      autoCreateTask: { enabled: false, listId: null, titlePrefix: '' },
    },
    seo: { ...draft.seo, canonicalUrl: '' },
    sections: draft.sections.map((section) => ({
      ...section,
      questions: section.questions.map((question) => {
        const seen = new Set<string>();
        return {
          ...question,
          options: question.options.map((option) => {
            const value = seen.has(option.value)
              ? createOptionValue(id())
              : option.value;
            seen.add(value);
            return { ...option, value };
          }),
        };
      }),
    })),
  };
  // The web app sets no limit for the text of a rule. What couldn't be opened again doesn't come in.
  return fromKept(toKept(taken)).ok ? { draft: taken, leftOut } : null;
}

/** The form as the web app's rules and checks take it. */
export const toDefinition = (draft: Draft): FormDefinition => ({
  ...draft,
  id: 'draft',
  wsId: '',
  creatorId: '',
  createdAt: '',
  updatedAt: '',
  shareCode: null,
  sections: draft.sections.map((section) => ({
    ...section,
    questions: section.questions.map((question) => ({
      ...question,
      sectionId: section.id,
    })),
  })),
});
