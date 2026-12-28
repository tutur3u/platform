import { Refused, words } from './check.ts';

/**
 * The saved choices that the app's own pages may read and change. The page
 * takes this list from here too, so it never sends another name.
 */
const anything = words(16_384);
const word = words(40, /^[a-z-]*$/);
export const CHOICES: Readonly<Record<string, (value: unknown) => string>> = {
  'lumen.language': words(2, /^(?:en|vi)$/),
  'lumen.theme': words(6, /^(?:light|dark|system)$/),
  'lumen.design': words(7, /^(?:classic|sorbet|)$/),
  'lumen.classicPalette': word,
  'lumen.sorbetPreset': word,
  // A built-in look, or "saved-" and a number.
  'lumen.look': words(60, /^[a-z0-9-]*$/),
  // The page reads these row by row and skips what it doesn't know.
  'lumen.themeProfiles': anything,
  'lumen.textSize': words(3, /^1[0-3]0$/),
  'lumen.reduceMotion': anything,
  'lumen.relativeTimes': anything,
  'lumen.sidebar': anything,
  'lumen.hiddenTabs': anything,
  'lumen.recordSize': anything,
  'lumen.explorerViews': anything,
  'lumen.graph.layout': anything,
  'lumen.graph.views': anything,
};

const OF_A_PROJECT = /^project\.([0-9a-f-]{36})\./;
/** The name of a choice without its project. Null if a page may not have it. */
export function choiceName(name: string, project: string): string | null {
  const own = OF_A_PROJECT.exec(name)?.[1];
  if (own !== undefined && own !== project) return null;
  const plain = name.replace(OF_A_PROJECT, '');
  return Object.hasOwn(CHOICES, plain) ? plain : null;
}

/** What the engine holds, without everything that is not for this page. */
export function choicesFor(
  saved: unknown,
  project: string
): Record<string, string> {
  if (typeof saved !== 'object' || saved === null) throw new Refused();
  const kept: Record<string, string> = {};
  for (const [name, value] of Object.entries(saved)) {
    const plain = choiceName(name, project);
    if (plain === null) continue;
    try {
      kept[name] = CHOICES[plain]?.(value) ?? '';
    } catch {
      // An old or odd value. The page then uses what it starts with.
    }
  }
  return kept;
}

/** From a page: one wrong name or value refuses all of them. */
export function choicesFrom(
  given: unknown,
  project: string
): Record<string, string> {
  if (typeof given !== 'object' || given === null || Array.isArray(given))
    throw new Refused();
  const names = Reflect.ownKeys(given);
  if (!names.length || names.length > 50) throw new Refused();
  return Object.fromEntries(
    names.map((name) => {
      const plain = typeof name === 'string' ? choiceName(name, project) : null;
      const check = plain === null ? undefined : CHOICES[plain];
      if (!check) throw new Refused();
      return [name, check((given as Record<string, unknown>)[String(name)])];
    })
  );
}
