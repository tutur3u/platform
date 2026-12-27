export interface MarkdownSlide {
  markdown: string;
  speakerNotes: string;
}

const slideSeparator = /^ {0,3}---[ \t]*$/;
const notesSeparator = /^ {0,3}<!-- notes -->[ \t]*$/;
const fenceLine = /^ {0,3}(`{3,}|~{3,})([\s\S]*)$/;

/**
 * Split a Markdown deck on standalone `---` lines. The first standalone
 * `<!-- notes -->` line in each slide starts its speaker notes.
 *
 * Delimiters may have up to three leading spaces and trailing spaces or tabs.
 * Top-level backtick and tilde fences protect delimiters in both sections.
 * Unclosed fences extend to the end of the input. This deck syntax does not
 * parse nested Markdown containers or reserve a special front matter block.
 *
 * Retained text keeps its original line endings and whitespace. Empty or
 * whitespace-only slides are omitted, unless they contain speaker notes.
 */
export function parseMarkdownDeck(source: string): MarkdownSlide[] {
  const slides: MarkdownSlide[] = [];
  let slideStart = 0;
  let notes: { delimiterStart: number; contentStart: number } | undefined;
  let openFence: string | undefined;

  function finishSlide(end: number) {
    const markdown = source.slice(slideStart, notes?.delimiterStart ?? end);
    const speakerNotes = notes ? source.slice(notes.contentStart, end) : '';
    if (markdown.trim() || speakerNotes.trim()) {
      slides.push({ markdown, speakerNotes });
    }
    notes = undefined;
  }

  const lines = /([^\r\n]*)(?:\r\n|\r|\n|$)/g;
  for (const match of source.matchAll(lines)) {
    const [rawLine, line = ''] = match;
    const lineStart = match.index;
    const lineEnd = lineStart + rawLine.length;
    const [, fenceRun, suffix = ''] = fenceLine.exec(line) ?? [];

    if (openFence) {
      if (
        fenceRun &&
        fenceRun[0] === openFence[0] &&
        fenceRun.length >= openFence.length &&
        /^[ \t]*$/.test(suffix)
      ) {
        openFence = undefined;
      }
      continue;
    }

    if (fenceRun && (fenceRun[0] === '~' || !suffix.includes('`'))) {
      openFence = fenceRun;
    } else if (slideSeparator.test(line)) {
      finishSlide(lineStart);
      slideStart = lineEnd;
    } else if (!notes && notesSeparator.test(line)) {
      notes = { delimiterStart: lineStart, contentStart: lineEnd };
    }
  }

  finishSlide(source.length);
  return slides;
}
