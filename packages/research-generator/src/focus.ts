import type { RenderedFile } from './render/documents';
import type { MentionChannel } from './truth';

/**
 * Targeted generation for one weak spot. A file is kept when it matches every
 * listed facet; values within one facet are alternatives. A noise value also
 * matches its numbered variants, so `rotated` keeps `rotated-90` and `rotated-270`.
 */
export interface GenerateFocus {
  formats?: readonly string[];
  languages?: readonly ('en' | 'vi')[];
  channels?: readonly MentionChannel[];
  factKinds?: readonly string[];
  noise?: readonly string[];
}

const focusFacets = {
  format: 'formats',
  language: 'languages',
  channel: 'channels',
  fact: 'factKinds',
  noise: 'noise',
} as const satisfies Record<string, keyof GenerateFocus>;

const channels: readonly MentionChannel[] = [
  'text-layer',
  'table',
  'email-body',
  'ocr',
];
const token = /^[a-z0-9][a-z0-9_-]{0,47}$/;
const maxValuesPerFacet = 8;

function values(
  name: string,
  input: readonly string[] | undefined
): string[] | undefined {
  if (input === undefined) return undefined;
  if (
    !Array.isArray(input) ||
    input.length === 0 ||
    input.length > maxValuesPerFacet ||
    input.some((value) => typeof value !== 'string' || !token.test(value))
  )
    throw new RangeError(`Invalid focus ${name}`);
  return [...new Set(input)].sort();
}

/** Validates a focus and returns it in a canonical form (sorted, deduplicated). */
export function parseFocus(input: GenerateFocus): GenerateFocus {
  if (!input || typeof input !== 'object')
    throw new RangeError('Invalid focus');
  const focus: GenerateFocus = {};
  const formats = values('formats', input.formats);
  if (formats) focus.formats = formats;
  const languages = values('languages', input.languages);
  if (languages) {
    if (languages.some((value) => value !== 'en' && value !== 'vi'))
      throw new RangeError('Invalid focus languages');
    focus.languages = languages as ('en' | 'vi')[];
  }
  const channelList = values('channels', input.channels);
  if (channelList) {
    if (channelList.some((value) => !channels.includes(value as never)))
      throw new RangeError('Invalid focus channels');
    focus.channels = channelList as MentionChannel[];
  }
  const factKinds = values('factKinds', input.factKinds);
  if (factKinds) focus.factKinds = factKinds;
  const noise = values('noise', input.noise);
  if (noise) focus.noise = noise;
  if (Object.keys(focus).length === 0) throw new RangeError('Empty focus');
  return focus;
}

/** Parses the CLI form `format=png-scan,noise=rotated,language=vi`. */
export function parseFocusFlag(text: string): GenerateFocus {
  const collected: Record<string, string[]> = {};
  for (const part of text.split(',')) {
    const [facet, value, extra] = part.split('=');
    const key =
      facet && Object.hasOwn(focusFacets, facet)
        ? focusFacets[facet as keyof typeof focusFacets]
        : undefined;
    if (!key || value === undefined || extra !== undefined)
      throw new RangeError(
        `Invalid --focus part "${part}". Use ${Object.keys(focusFacets).join('|')}=<value>`
      );
    (collected[key] ??= []).push(value);
  }
  return parseFocus(collected as GenerateFocus);
}

/** The CLI form of a focus, the inverse of `parseFocusFlag`. */
export function focusFlag(focus: GenerateFocus): string {
  const canonical = parseFocus(focus);
  return Object.entries(focusFacets)
    .flatMap(([facet, key]) =>
      (canonical[key] ?? []).map((value) => `${facet}=${value}`)
    )
    .join(',');
}

export function focusMatches(
  focus: GenerateFocus,
  file: Pick<RenderedFile, 'format' | 'mentions' | 'noise'>,
  factKinds: ReadonlyMap<string, string>
): boolean {
  if (focus.formats && !focus.formats.includes(file.format)) return false;
  if (
    focus.languages &&
    !file.mentions.some((mention) =>
      focus.languages?.includes(mention.language)
    )
  )
    return false;
  if (
    focus.channels &&
    !file.mentions.some((mention) => focus.channels?.includes(mention.channel))
  )
    return false;
  if (
    focus.factKinds &&
    !file.mentions.some((mention) =>
      focus.factKinds?.includes(factKinds.get(mention.factId) ?? '')
    )
  )
    return false;
  if (
    focus.noise &&
    !file.noise.some((tag) =>
      focus.noise?.some((value) => tag === value || tag.startsWith(`${value}-`))
    )
  )
    return false;
  return true;
}
