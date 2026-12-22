/**
 * Smart Populate planning: the settings a run uses, their bounds, the batch schedule
 * (which dataset, industry and facet each batch gets) and the instruction sent for it.
 * Pure and framework-free, so the schedule and prompts are fixture-tested.
 */

export const INDUSTRIES = [
  'healthcare', 'finance', 'education', 'retail', 'logistics', 'hospitality', 'manufacturing',
  'software', 'agriculture', 'real_estate', 'media', 'nonprofit', 'public_sector', 'energy',
] as const;
export type IndustryPreset = (typeof INDUSTRIES)[number];

/** English names go into the instruction; the UI shows translated names. */
export const INDUSTRY_PROMPT_NAMES: Record<IndustryPreset, string> = {
  healthcare: 'healthcare', finance: 'finance and banking', education: 'education', retail: 'retail and e-commerce',
  logistics: 'logistics and transport', hospitality: 'hospitality and travel', manufacturing: 'manufacturing',
  software: 'software and SaaS', agriculture: 'agriculture and food', real_estate: 'real estate and construction',
  media: 'media and entertainment', nonprofit: 'non-profit organisations', public_sector: 'public sector', energy: 'energy and utilities',
};

/** Facets rotate between batches so a wide run does not settle on one kind of example. */
const FACETS = [
  'small local businesses', 'large enterprises', 'early-stage startups', 'rural communities', 'dense cities',
  'cross-border teams', 'seasonal peaks', 'budget-constrained cases', 'premium or high-touch cases', 'edge cases and unusual situations',
] as const;

export type IndustryMode = 'single' | 'mix' | 'rotate';
export type Diversity = 'focused' | 'balanced' | 'wide';
export type ContentLanguage = 'app' | 'en' | 'vi' | 'mixed';
export type SaveMode = 'review' | 'auto';

export interface PopulateSettings {
  industries: string[];
  custom: string[];
  mode: IndustryMode;
  diversity: Diversity;
  language: ContentLanguage;
  batchSize: number;
  batches: number;
  /** Stop once estimated spend reaches this many US dollars; 0 means no spend cap beyond the batch bound. */
  maxCostUsd: number;
  saveMode: SaveMode;
  focus: string;
}

export const POPULATE_LIMITS = {
  batchSize: { min: 1, max: 20 },
  batches: { min: 1, max: 10 },
  /** The most records one run may ask for, whatever the batch settings. */
  records: 200,
  maxCostUsd: 50,
  custom: 8,
  customLength: 40,
  focus: 400,
  /** Titles named in an instruction so the model avoids repeating them. */
  avoidTitles: 40,
  avoidChars: 1_200,
  /** Server limit is 4 000; this leaves room for the server's own trimming. */
  instruction: 3_800,
  /** Failures in a row that end a run, and attempts per batch for a busy generator. */
  failuresInRow: 2,
  busyRetries: 1,
} as const;

export const DEFAULT_SETTINGS: PopulateSettings = {
  industries: ['software', 'healthcare', 'retail'],
  custom: [],
  mode: 'mix',
  diversity: 'balanced',
  language: 'app',
  batchSize: 5,
  batches: 3,
  maxCostUsd: 0,
  saveMode: 'review',
  focus: '',
};

const clampInt = (value: unknown, min: number, max: number, fallback: number) => {
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(number) ? Math.min(max, Math.max(min, Math.round(number))) : fallback;
};

/** A custom industry label: one line, bounded, without characters that could steer the prompt. */
export function cleanIndustry(value: string) {
  return value.replace(/[\r\n\t"`{}<>[\]]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, POPULATE_LIMITS.customLength);
}

/** Brings stored or typed settings back inside their bounds; unknown values take the default. */
export function normalizeSettings(input: Partial<Record<keyof PopulateSettings, unknown>> | null | undefined): PopulateSettings {
  const value = input ?? {};
  const pick = <T extends string>(item: unknown, allowed: readonly T[], fallback: T): T =>
    allowed.includes(item as T) ? (item as T) : fallback;
  const industries = Array.isArray(value.industries)
    ? [...new Set(value.industries.filter((item): item is IndustryPreset => INDUSTRIES.includes(item as IndustryPreset)))]
    : DEFAULT_SETTINGS.industries;
  const custom = Array.isArray(value.custom)
    ? [...new Set(value.custom.filter((item): item is string => typeof item === 'string').map(cleanIndustry).filter(Boolean))]
        .slice(0, POPULATE_LIMITS.custom)
    : [];
  const cost = typeof value.maxCostUsd === 'number' && Number.isFinite(value.maxCostUsd) ? value.maxCostUsd : 0;
  return {
    industries,
    custom,
    mode: pick(value.mode, ['single', 'mix', 'rotate'] as const, DEFAULT_SETTINGS.mode),
    diversity: pick(value.diversity, ['focused', 'balanced', 'wide'] as const, DEFAULT_SETTINGS.diversity),
    language: pick(value.language, ['app', 'en', 'vi', 'mixed'] as const, DEFAULT_SETTINGS.language),
    batchSize: clampInt(value.batchSize, POPULATE_LIMITS.batchSize.min, POPULATE_LIMITS.batchSize.max, DEFAULT_SETTINGS.batchSize),
    batches: clampInt(value.batches, POPULATE_LIMITS.batches.min, POPULATE_LIMITS.batches.max, DEFAULT_SETTINGS.batches),
    maxCostUsd: Math.min(POPULATE_LIMITS.maxCostUsd, Math.max(0, Math.round(cost * 100) / 100)),
    saveMode: pick(value.saveMode, ['review', 'auto'] as const, DEFAULT_SETTINGS.saveMode),
    focus: typeof value.focus === 'string' ? value.focus.slice(0, POPULATE_LIMITS.focus) : '',
  };
}

/** The industries a run draws from, presets first; an empty choice means a general mix. */
export function chosenIndustries(settings: PopulateSettings): string[] {
  const all = [...settings.industries, ...settings.custom.map((item) => `custom:${item}`)];
  return settings.mode === 'single' ? all.slice(0, 1) : all;
}

export function industryPromptName(industry: string) {
  if (industry.startsWith('custom:')) return cleanIndustry(industry.slice('custom:'.length));
  return INDUSTRY_PROMPT_NAMES[industry as IndustryPreset] ?? 'general business';
}

/** A small seeded generator, so a run's schedule is reproducible from its seed. */
export function seededRandom(seed: number) {
  let state = seed >>> 0 || 0x9e3779b9;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4_294_967_296;
  };
}

function shuffled<T>(items: readonly T[], random: () => number) {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [copy[index], copy[other]] = [copy[other]!, copy[index]!];
  }
  return copy;
}

export interface PlannedBatch {
  index: number;
  collectionId: string;
  /** A preset id, `custom:<label>`, or `general`. */
  industry: string;
  facet: string | null;
  locale: 'en' | 'vi';
  count: number;
}

/**
 * The batches of a run. Datasets take turns so each gets a share; industries follow the
 * mode: `single` keeps the first, `mix` cycles in order, `rotate` draws from a seeded
 * shuffle so no industry repeats until all have had a turn. The total never passes the
 * record bound, so a run's size is known before it starts.
 */
export function planBatches(settings: PopulateSettings, collectionIds: string[], appLanguage: 'en' | 'vi', seed: number): PlannedBatch[] {
  if (!collectionIds.length) return [];
  const random = seededRandom(seed);
  const industries = chosenIndustries(settings);
  const pool = industries.length ? industries : ['general'];
  let order = settings.mode === 'rotate' ? shuffled(pool, random) : pool;
  const facets = settings.diversity === 'focused' ? [] : shuffled(FACETS, random);
  const batches: PlannedBatch[] = [];
  let remaining = POPULATE_LIMITS.records;
  for (let index = 0; index < settings.batches && remaining > 0; index += 1) {
    const turn = index % order.length;
    if (settings.mode === 'rotate' && turn === 0 && index > 0) order = shuffled(pool, random);
    const count = Math.min(settings.batchSize, remaining);
    remaining -= count;
    const locale = settings.language === 'mixed' ? (index % 2 === 0 ? 'en' : 'vi')
      : settings.language === 'app' ? appLanguage : settings.language;
    batches.push({
      index,
      collectionId: collectionIds[index % collectionIds.length]!,
      industry: order[turn]!,
      facet: facets.length ? facets[index % facets.length]! : null,
      locale,
      count,
    });
  }
  return batches;
}

export const plannedRecords = (batches: PlannedBatch[]) => batches.reduce((sum, batch) => sum + batch.count, 0);

const DIVERSITY_TEXT: Record<Diversity, string> = {
  focused: 'Keep the records consistent in style, while each one still covers a different situation.',
  balanced: 'Vary names, sizes, places, amounts, dates and wording so that no two records feel alike.',
  wide: 'Make every record clearly different: different kinds of organisations, regions, scales, values, ' +
    'lengths and tones, including some uncommon but plausible cases.',
};

/** Keeps a title list inside its bounds and free of characters that could break out of the list. */
function avoidList(titles: string[]) {
  const out: string[] = [];
  let size = 0;
  for (const title of titles.slice(-POPULATE_LIMITS.avoidTitles).reverse()) {
    const clean = title.replace(/[\r\n"`]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
    if (!clean || size + clean.length > POPULATE_LIMITS.avoidChars) continue;
    out.push(clean);
    size += clean.length + 2;
  }
  return out.reverse();
}

/**
 * The instruction for one batch. It asks for fictional records only and names nothing
 * from the user's stored data. The dialog only reuses titles generated within this run.
 */
export function batchInstruction(batch: PlannedBatch, settings: PopulateSettings, syntheticTitles: string[]) {
  const lines = [
    `Create ${batch.count} realistic but entirely fictional sample records for the ${industryPromptName(batch.industry)} industry.`,
    batch.facet ? `This batch focuses on ${batch.facet}.` : '',
    DIVERSITY_TEXT[settings.diversity],
    'Invent every person, company, address, email and phone number; never use real private people or real contact details. ' +
      'Use example.com for emails and clearly fictional numbers.',
    `Write the values in ${batch.locale === 'vi' ? 'Vietnamese' : 'English'}.`,
  ];
  const avoid = avoidList(syntheticTitles);
  if (avoid.length) lines.push(`Do not repeat or closely paraphrase these existing sample titles: ${avoid.map((item) => `"${item}"`).join('; ')}.`);
  const focus = settings.focus.replace(/\s+/g, ' ').trim();
  if (focus) lines.push(`Additional direction from the user: ${focus}`);
  let text = lines.filter(Boolean).join('\n');
  if (text.length > POPULATE_LIMITS.instruction) text = text.slice(0, POPULATE_LIMITS.instruction);
  return text;
}
