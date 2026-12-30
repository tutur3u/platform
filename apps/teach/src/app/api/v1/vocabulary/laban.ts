import * as cheerio from 'cheerio/slim';

export interface DictionaryDetails {
  definition: string;
  examples: string[];
  pronunciation: string;
  word: string;
}

export interface VocabularySuggestion {
  beta: boolean;
  definition?: string;
  pronunciation?: string;
  url: string;
  word: string;
}

export const LABAN_ORIGIN = 'https://dict.laban.vn';
export const LABAN_TIMEOUT_MS = 5_000;

export function emptyDictionaryDetails(word: string): DictionaryDetails {
  return {
    definition: '',
    examples: [],
    pronunciation: '',
    word,
  };
}

export function normalizeText(value: string) {
  return value
    .replace(/\u00a0/gu, ' ')
    .replace(/\s+/gu, ' ')
    .replace(/\u2026/gu, '...')
    .trim();
}

export function labanFindUrl(word: string) {
  const url = new URL('/find', LABAN_ORIGIN);
  url.searchParams.set('type', '1');
  url.searchParams.set('query', word);
  return url.toString();
}

function safeLabanUrl(path: unknown, fallbackWord: string) {
  const trimmedPath = typeof path === 'string' ? path.trim() : '';

  if (!trimmedPath || trimmedPath.startsWith('//')) {
    return labanFindUrl(fallbackWord);
  }

  if (
    !trimmedPath.startsWith('/') &&
    !trimmedPath.startsWith('http://') &&
    !trimmedPath.startsWith('https://')
  ) {
    return labanFindUrl(fallbackWord);
  }

  try {
    const url = new URL(trimmedPath, LABAN_ORIGIN);

    return url.origin === LABAN_ORIGIN
      ? url.toString()
      : labanFindUrl(fallbackWord);
  } catch {
    return labanFindUrl(fallbackWord);
  }
}

const MAX_BODY_BYTES = 512 * 1024;
const MAX_MARKUP_STARTS = 2048;

// Bound the decoded transport stream even for compressed or chunked responses.
async function readDictionaryBody(response: Response) {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const bytes = new Uint8Array(MAX_BODY_BYTES);
  let used = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return new TextDecoder().decode(bytes.subarray(0, used));
      if (value.byteLength > MAX_BODY_BYTES - used) {
        void reader.cancel().catch(() => {});
        throw new RangeError('Dictionary response too large');
      }
      bytes.set(value, used);
      used += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
}

// Also bound tree size before parsing. JSON previews may contain isolated
// surrogate escapes even after the outer response was decoded as UTF-8.
function loadDictionaryHtml(html: string) {
  if (html.length > MAX_BODY_BYTES) {
    throw new RangeError('Dictionary HTML too large');
  }
  let starts = 0;
  for (const char of html) {
    if (char === '<' && ++starts > MAX_MARKUP_STARTS) {
      throw new RangeError('Too much dictionary markup');
    }
  }
  const cleaned = html
    .replaceAll('\0', '\uFFFD')
    .replace(/[\uD800-\uDFFF]/gu, '\uFFFD');
  if (new TextEncoder().encode(cleaned).length > MAX_BODY_BYTES) {
    throw new RangeError('Dictionary HTML too large');
  }
  return cheerio.load(cleaned);
}

function extractSuggestionPreview(html: string) {
  const $ = loadDictionaryHtml(html);
  const pronunciationElement = $('.fr').first().clone();
  pronunciationElement.find('img').remove();

  return {
    word: normalizeText($('.fl').first().text()),
    pronunciation: normalizeText(pronunciationElement.text()),
    definition: normalizeText($('p').first().text()) || undefined,
  };
}

export function normalizeLabanSuggestions(payload: unknown) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return [] satisfies VocabularySuggestion[];
  }

  const rawSuggestions = (payload as { suggestions?: unknown }).suggestions;
  if (!Array.isArray(rawSuggestions)) {
    return [] satisfies VocabularySuggestion[];
  }

  return rawSuggestions
    .slice(0, 50)
    .map((item) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) {
        return null;
      }

      const suggestion = item as Record<string, unknown>;
      const data = typeof suggestion.data === 'string' ? suggestion.data : '';
      const select =
        typeof suggestion.select === 'string' ? suggestion.select : '';
      let preview: ReturnType<typeof extractSuggestionPreview> | undefined;
      try {
        preview = data ? extractSuggestionPreview(data) : undefined;
      } catch (error) {
        if (error instanceof RangeError) return null;
        throw error;
      }
      const word = normalizeText(select) || preview?.word;

      if (!word) return null;

      return {
        beta: false,
        ...(preview?.definition ? { definition: preview.definition } : {}),
        ...(preview?.pronunciation
          ? { pronunciation: preview.pronunciation }
          : {}),
        url: safeLabanUrl(suggestion.link, word),
        word,
      };
    })
    .filter((item): item is VocabularySuggestion => item !== null);
}

export async function fetchLaban(url: URL, signal: AbortSignal) {
  const options: RequestInit = {
    // A framework cache could buffer an independent clone past the read limit.
    cache: 'no-store',
    headers: {
      Accept:
        'text/html,application/xhtml+xml,application/xml;q=0.9,application/json;q=0.8,*/*;q=0.7',
      'Accept-Language': 'en-US,en;q=0.9,vi;q=0.8',
      Referer: LABAN_ORIGIN,
    },
    signal,
  };

  const response = await fetch(url, options);
  return {
    ok: response.ok,
    status: response.status,
    text: () => readDictionaryBody(response),
  };
}

function extractPrimaryDefinitions(
  $: cheerio.CheerioAPI,
  $content: cheerio.Cheerio<any>
) {
  const definitions: string[] = [];

  $content.children().each((_index: number, element: any) => {
    const node = $(element as any);

    if (node.is('.bold.dot-blue')) {
      return false;
    }

    if (!node.is('.green.bold.margin25, .grey.bold.margin25')) {
      return undefined;
    }

    const text = normalizeText(node.text());
    if (text && !definitions.includes(text)) {
      definitions.push(text);
    }

    return undefined;
  });

  return definitions;
}

export function extractLabanDetails(html: string, fallbackWord: string) {
  const $ = loadDictionaryHtml(html);
  const title = $('.word_tab_title_0 h2').first().clone();
  title.find('span').remove();

  const word = normalizeText(title.text()) || fallbackWord;
  const pronunciation = normalizeText(
    $('.word_tab_title_0 .color-black').first().text()
  );
  const content = $('.slide_content[rel="0"] .content').first();

  if (!content.length) {
    return emptyDictionaryDetails(word);
  }

  const partOfSpeech = normalizeText(
    content.find('.bg-grey.bold.font-large span').first().text()
  );
  const definitions = extractPrimaryDefinitions($, content);
  const definitionText = definitions.slice(0, 2).join('; ');
  const definition =
    partOfSpeech && definitionText
      ? `${partOfSpeech}: ${definitionText}`
      : definitionText;
  const exampleCandidates: string[] = content
    .find('.color-light-blue.margin25')
    .toArray()
    .map((element: any): string => normalizeText($(element).text()))
    .filter((value: string) => value.length > 0);
  const examples = Array.from(new Set(exampleCandidates)).slice(0, 5);

  return {
    definition,
    examples,
    pronunciation,
    word,
  } satisfies DictionaryDetails;
}
