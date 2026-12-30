// Matches apps/mobile/lib/core/utils/search_text.dart and apps/mobile/lib/core/cache/local_search.dart

const FOLD_GROUPS: Readonly<Record<string, string>> = {
  a: 'àáạảãâầấậẩẫăằắặẳẵ',
  e: 'èéẹẻẽêềếệểễ',
  i: 'ìíịỉĩ',
  o: 'òóọỏõôồốộổỗơờớợởỡ',
  u: 'ùúụủũưừứựửữ',
  y: 'ỳýỵỷỹ',
  d: 'đ',
};

const FOLD_TABLE: ReadonlyMap<string, string> = (() => {
  const table = new Map<string, string>();
  for (const [base, chars] of Object.entries(FOLD_GROUPS)) {
    for (const ch of chars) {
      table.set(ch, base);
    }
  }
  return table;
})();

/**
 * Lowercases and strips Vietnamese diacritics so "mui gio" matches "Múi giờ".
 * Removes Unicode combining marks (U+0300..U+036F) before mapping precomposed letters.
 */
export function foldSearchText(value: string): string {
  const lowered = value.toLowerCase();
  let stripped = '';
  for (const ch of lowered) {
    const cp = ch.codePointAt(0);
    if (cp !== undefined && cp >= 0x0300 && cp <= 0x036f) {
      continue;
    }
    stripped += FOLD_TABLE.get(ch) ?? ch;
  }
  return stripped.trim();
}

/** Alias for `foldSearchText` used across local search filters. */
export const normalizeSearchText = foldSearchText;

/** Diacritic-folding case-insensitive substring check. */
export function matchesFoldedSearch(
  value: string | null | undefined,
  query: string
): boolean {
  const foldedQuery = foldSearchText(query);
  if (foldedQuery.length === 0) return true;
  if (value === null || value === undefined) return false;
  return foldSearchText(value).includes(foldedQuery);
}

type IlikeToken =
  | { readonly kind: 'any' }
  | { readonly kind: 'one' }
  | { readonly kind: 'literal'; readonly char: string };

export interface LocalIlikeMatcher {
  test(value: string): boolean;
}

function tokenizeIlikeQuery(query: string): readonly IlikeToken[] {
  const tokens: IlikeToken[] = [{ kind: 'any' }];
  let escaped = false;

  for (const ch of Array.from(query.toLowerCase())) {
    if (escaped) {
      tokens.push({ kind: 'literal', char: ch });
      escaped = false;
    } else if (ch === '\\') {
      escaped = true;
    } else if (ch === '%') {
      const prev = tokens[tokens.length - 1];
      if (prev === undefined || prev.kind !== 'any') {
        tokens.push({ kind: 'any' });
      }
    } else if (ch === '_') {
      tokens.push({ kind: 'one' });
    } else {
      tokens.push({ kind: 'literal', char: ch });
    }
  }

  if (escaped) {
    tokens.push({ kind: 'literal', char: '%' });
  } else {
    const prev = tokens[tokens.length - 1];
    if (prev === undefined || prev.kind !== 'any') {
      tokens.push({ kind: 'any' });
    }
  }

  return tokens;
}

/**
 * Matches `textChars` against `tokens` in worst-case O(text.length * tokens.length)
 * time and O(1) auxiliary space without constructing a RegExp.
 */
function matchIlikeTokens(
  textChars: readonly string[],
  tokens: readonly IlikeToken[]
): boolean {
  let ti = 0;
  let pi = 0;
  let starPi = -1;
  let starTi = 0;

  while (ti < textChars.length) {
    const token = tokens[pi];
    if (
      token !== undefined &&
      (token.kind === 'one' ||
        (token.kind === 'literal' && token.char === textChars[ti]))
    ) {
      ti += 1;
      pi += 1;
    } else if (token !== undefined && token.kind === 'any') {
      starPi = pi;
      starTi = ti;
      pi += 1;
    } else if (starPi !== -1) {
      pi = starPi + 1;
      starTi += 1;
      ti = starTi;
    } else {
      return false;
    }
  }

  while (pi < tokens.length) {
    const token = tokens[pi];
    if (token === undefined || token.kind !== 'any') {
      return false;
    }
    pi += 1;
  }

  return true;
}

/**
 * Compiles a PostgreSQL ILIKE substring matcher over visible text.
 * Retains accents and spacing; supports SQL `%`, `_`, and `\` escapes.
 */
export function compileLocalIlike(query: string): LocalIlikeMatcher {
  const tokens = tokenizeIlikeQuery(query);
  return {
    test(value: string): boolean {
      const textChars = Array.from(value.toLowerCase());
      return matchIlikeTokens(textChars, tokens);
    },
  };
}

/** Matches `value` against `query` using PostgreSQL ILIKE substring rules. */
export function localIlike(
  value: string | null | undefined,
  query: string
): boolean {
  if (query.length === 0) return true;
  if (value === null || value === undefined) return false;
  return compileLocalIlike(query).test(value);
}
