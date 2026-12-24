/** One page of the web that a search found or that was read, as it is kept with an answer. */
export interface WebPage {
  /** Its number in the chat, cited as [W3]. */
  number: number;
  title: string;
  address: string;
  /** When it was found or read. */
  at: number;
  /** Its text was read, not only the lines a search shows. */
  read?: true;
}

/** What an answer took from the web, kept apart from its records. */
export interface WebUsed {
  /** The words that were sent, as they were sent. Without words when some came from a record, so deleting the record leaves none behind. */
  searches: { words?: string }[];
  pages: WebPage[];
  /** A search was not sent, as it held words that only stand in records. */
  held?: true;
  /** Nothing of the web came for this answer or one before it: a search was held back or failed. */
  nothing?: true;
}

/** What a person accepts by turning the web on. It is said, with this link, before every way to turn it on. */
export const FIRECRAWL_TERMS = 'https://www.firecrawl.dev/terms-of-service';

/** The providers whose models may use the web in the chat, out of those that look things up. Settings names them, so both change together. */
export const ON_THE_WEB: readonly string[] = ['openai', 'anthropic', 'google'];

/** Tuturuuu AI Studio, a server of Tuturuuu. A project that used the web never asks it; see `NotToOurs`. */
export const isOurs = (provider?: string | null) => provider === 'tuturuuu-ai';

export const WEB_LIMITS = {
  /** For one message of the person. */
  searches: 3, pages: 3,
  /** Addresses in a pasted question that can still be opened. Among more, the one a model picks could tell what stands in a record. */
  pasted: 3,
  /** Tries that were refused count too, so a model cannot go on guessing which words pass. */
  tries: 10,
  results: 5, query: 200, word: 24,
  /** Characters of one page, of the lines of one result, and of everything together. */
  page: 8_000, lines: 500, chars: 26_000,
  /** One search or page. */
  ms: 30_000,
  /** The most an answer of Firecrawl may be before it is read. */
  bytes: 3 * 1024 * 1024,
} as const;

/** What Firecrawl charges, in its credits. A PDF costs one more for each of its pages, of which only the first few are read. */
export const CREDITS = { search: 2, page: 1, filePages: 3 } as const;
export const DAILY = { least: 5, most: 1_000, initial: 60 } as const;
