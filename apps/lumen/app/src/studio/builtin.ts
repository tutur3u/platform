import { BUILTIN_TEXT } from './builtin-text';

/** Skills that come with the app. They live here only, so an update changes them and never a person's own. */
export const BUILTIN_KEYS = ['meeting', 'week', 'prepare', 'compare', 'gaps', 'tasks', 'count', 'plain'] as const;
export type BuiltinKey = typeof BUILTIN_KEYS[number];
/** `auto` sends one line about each skill, and the model follows the one that fits the question. */
export type BuiltinChoice = BuiltinKey | 'auto';
export type SkillLanguage = 'en' | 'vi';

/** The built-in skill of one chat, for as long as the chat keeps the same revision. */
export interface ChosenBuiltin { skill: BuiltinChoice; locale: SkillLanguage; revision: string }

/** What is known about the question a skill is applied to. */
export interface SkillFit {
  locale?: SkillLanguage;
  /** The model's context window. Unknown for closed models, which have room for the full text. */
  tokens?: number;
  now?: Date;
}

/** At or below this window the short form is sent. */
export const SMALL_CONTEXT = 8_192;

/** Chats keep these ids. Never change or reuse one. */
const IDS: Record<BuiltinChoice, string> = {
  auto: '6c756d65-6e00-4000-8000-000000000000',
  meeting: '6c756d65-6e00-4000-8000-000000000001',
  week: '6c756d65-6e00-4000-8000-000000000002',
  prepare: '6c756d65-6e00-4000-8000-000000000003',
  compare: '6c756d65-6e00-4000-8000-000000000004',
  gaps: '6c756d65-6e00-4000-8000-000000000005',
  tasks: '6c756d65-6e00-4000-8000-000000000006',
  count: '6c756d65-6e00-4000-8000-000000000007',
  plain: '6c756d65-6e00-4000-8000-000000000008',
};
export const BUILTIN_CHOICES: readonly BuiltinChoice[] = ['auto', ...BUILTIN_KEYS];
export const builtinId = (choice: BuiltinChoice) => IDS[choice];
export const builtinFor = (id: string) => BUILTIN_CHOICES.find((choice) => IDS[choice] === id);

/** Changes whenever the shipped words do, so a page opened before an update has to look again. */
function fingerprint(text: string) {
  let hash = 0x811c9dc5;
  for (let at = 0; at < text.length; at += 1) hash = Math.imul(hash ^ text.charCodeAt(at), 0x01000193) >>> 0;
  return hash;
}
const VERSIONS = Object.fromEntries(BUILTIN_CHOICES.map((choice) => [choice, fingerprint(JSON.stringify(choice === 'auto'
  ? BUILTIN_TEXT : [BUILTIN_TEXT.en.skills[choice], BUILTIN_TEXT.vi.skills[choice], BUILTIN_TEXT.en.rule, BUILTIN_TEXT.vi.rule]))])) as Record<BuiltinChoice, number>;
export const builtinVersion = (choice: BuiltinChoice) => VERSIONS[choice];

/** The full instructions, as shown on the skills page and copied into a skill of one's own. */
export function builtinBody(key: BuiltinKey, locale: SkillLanguage) {
  const words = BUILTIN_TEXT[locale];
  return `${words.skills[key].full}\n\n${words.rule}`;
}

const day = (now: Date) => [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((part) => String(part).padStart(2, '0')).join('-');

/** What goes to the model before the records. `on` are the skills the person has not turned off. */
export function builtinPrompt(choice: BuiltinChoice, on: readonly BuiltinKey[], fit: SkillFit = {}) {
  const words = BUILTIN_TEXT[fit.locale ?? 'en'];
  const today = `${words.today} ${day(fit.now ?? new Date())}.`;
  if (choice === 'auto') {
    return [`${words.choose} ${today}`, ...on.map((key) => `- ${words.skills[key].line}`), words.shortRule].join('\n') + '\n\n';
  }
  const small = fit.tokens !== undefined && fit.tokens <= SMALL_CONTEXT;
  const { full, short } = words.skills[choice];
  return `${words.follow} ${today}\n${small ? `${short}\n${words.shortRule}` : `${full}\n${words.rule}`}\n\n`;
}
