export const SKILLS = [
  'meeting',
  'week',
  'prepare',
  'compare',
  'gaps',
  'tasks',
  'count',
  'plain',
] as const;
export type Skill = (typeof SKILLS)[number];
export type SkillList = { ticket: string; off: Skill[] };

export function skill(value: unknown): value is Skill {
  return SKILLS.some((key) => key === value);
}

export function switches(value: unknown): value is Skill[] {
  return (
    Array.isArray(value) &&
    value.length <= SKILLS.length &&
    new Set(value).size === value.length &&
    Array.from(value).every(skill)
  );
}
