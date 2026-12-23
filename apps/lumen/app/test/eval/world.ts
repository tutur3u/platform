import { type Fact, type Lang, partsOf, type SetName } from './sets';

export type { Lang };

/** Invented people, companies and projects. Nothing here refers to anyone real. */

export function random(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1));
  const pick = <T>(items: readonly T[]) => items[int(0, items.length - 1)]!;
  const shuffle = <T>(items: readonly T[]) => {
    const out = [...items];
    for (let i = out.length - 1; i > 0; i -= 1) {
      const j = int(0, i);
      [out[i], out[j]] = [out[j]!, out[i]!];
    }
    return out;
  };
  return { next, int, pick, shuffle };
}
export type Random = ReturnType<typeof random>;

export interface Project {
  id: string; lang: Lang; name: string; client: string; lead: string; helper: string; city: string;
  budget: number; oldBudget: number; firstDate: string; finalDate: string; reason: readonly [string, string];
  item: string; quantity: number; supplier: string; helperTask: string; taskWord: string; metOn: string; mailOn: string;
}
export interface Person { id: string; lang: Lang; name: string; company: string; fact: Fact; value: string }

const day = (year: number, month: number, date: number) => new Date(Date.UTC(year, month - 1, date)).toISOString().slice(0, 10);

export function buildWorld(set: SetName) {
  const parts = partsOf(set);
  const { cities, items: things, reasons: causes, tasks: jobs, facts } = parts.values;
  const rng = random(parts.seed);
  const people = { en: rng.shuffle(parts.people.en), vi: rng.shuffle(parts.people.vi) };
  const companies = { en: rng.shuffle(parts.companies.en), vi: rng.shuffle(parts.companies.vi) };
  const names = { en: rng.shuffle(parts.projects.en), vi: rng.shuffle(parts.projects.vi) };
  const projects: Project[] = [];
  for (const lang of ['en', 'vi'] as const) {
    const items = rng.shuffle(things[lang]);
    const reasons = rng.shuffle(causes[lang]);
    const tasks = rng.shuffle(jobs[lang]);
    for (let index = 0; index < 4; index += 1) {
      const scale = lang === 'en' ? 1 : 10_000;
      const budget = rng.int(41, 97) * 1_000 * scale + rng.int(1, 9) * 100 * scale;
      projects.push({
        id: `${lang}${index}`, lang, name: names[lang][index]!, client: companies[lang][index]!, lead: people[lang][index]!,
        helper: people[lang][index + 4]!, city: cities[lang][index]!, budget, oldBudget: budget - rng.int(3, 11) * 1_000 * scale,
        firstDate: day(2027, 2 + index, rng.int(3, 12)), finalDate: day(2027, 4 + index, rng.int(14, 27)),
        reason: reasons[index]!, item: items[index]!, quantity: rng.int(112, 987), supplier: companies[lang][4 + (index % 2)]!,
        helperTask: tasks[index]![0], taskWord: tasks[index]![1],
        metOn: day(2026, 12, 7 + index), mailOn: day(2026, 11, 9 + index * 3),
      });
    }
  }
  const kinds = ['allergy', 'desk', 'instrument'] as const;
  const persons: Person[] = (['en', 'vi'] as const).flatMap((lang) => [4, 5, 6].map((at, index) => ({
    id: `p-${lang}${index}`, lang, name: people[lang][at]!, company: companies[lang][index]!, fact: kinds[index]!,
    value: rng.pick(facts[lang][kinds[index]!]),
  })));
  return { set, rng, projects, persons, people, companies };
}
export type World = ReturnType<typeof buildWorld>;
