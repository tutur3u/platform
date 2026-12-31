import { SKILLS, type Skill, switches } from '../../../../../src/shared/skills';
import { builtinPrompt, SMALL_CONTEXT, type SkillLanguage } from '../../../studio/builtin';
import { QUESTION_LIMIT } from '../../components/conversation-text';

export function availableSkills(off: unknown) {
  if (!switches(off)) throw new Error();
  return SKILLS.filter((key) => !off.includes(key));
}

/** The preview and the editable question use exactly the same words. */
export function previewSkill(key: Skill, language: SkillLanguage, now: Date, short: boolean) {
  return builtinPrompt(key, [key], { locale: language, now, tokens: short ? SMALL_CONTEXT : undefined }).trimEnd();
}

export function skillDraft(instructions: string, draft: string) {
  const prefix = instructions + '\n\n';
  if (draft === instructions || draft.startsWith(prefix)) return draft;
  const next = prefix + draft;
  return next.length <= QUESTION_LIMIT ? next : undefined;
}
