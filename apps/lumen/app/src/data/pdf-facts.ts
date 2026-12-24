import { MOST_TOKENS, PAGE_TOKENS, pageTokens } from '../chat-files/native';
import { estimateTokens } from '../local-ai/context-room';

export interface PdfFacts {
  pages: number;
  /** About what its pages and words take of a model's window. Once that is too much for one question, the rest is not counted. */
  tokens: number;
  /** It is locked in some way, also when it opens without a password. The makers of models refuse those. */
  locked: boolean;
}

/** pdf.js believes the number of pages a file gives for itself. Without that number it goes through the pages and counts them. */
function withoutCount() {
  const { get } = Map.prototype;
  Map.prototype.get = function (this: Map<unknown, unknown>, key: unknown) { return key === 'Count' && this.has('Kids') ? undefined : Reflect.apply(get, this, [key]); };
  return () => { Map.prototype.get = get; };
}

/**
 * How many pages a PDF has, and about how much is written on them. For the process that reads documents: nothing of the file
 * is drawn or run. A file with a page that cannot be read, or that stands in it twice, has no facts.
 */
export async function pdfFacts(bytes: Buffer): Promise<PdfFacts> {
  const { getResolvedPDFJS } = await import('unpdf');
  const { getDocument } = await getResolvedPDFJS();
  const undo = withoutCount();
  const task = getDocument({ data: new Uint8Array(bytes), maxImageSize: 16_777_216, enableXfa: false });
  try {
    const pdf = await task.promise;
    const { info } = await pdf.getMetadata();
    const facts = { pages: pdf.numPages, tokens: pdf.numPages * PAGE_TOKENS, locked: Boolean((info as { EncryptFilterName?: unknown }).EncryptFilterName) };
    if (facts.locked || facts.tokens > MOST_TOKENS) return facts;
    facts.tokens = 0;
    for (let at = 1; at <= facts.pages && facts.tokens <= MOST_TOKENS; at += 1) {
      const page = await pdf.getPage(at);
      const { items } = await page.getTextContent();
      facts.tokens += pageTokens(items.reduce((sum, item) => sum + ('str' in item ? estimateTokens(item.str) : 0), 0));
      page.cleanup();
    }
    return facts;
  } finally { undo(); await task.destroy(); }
}
