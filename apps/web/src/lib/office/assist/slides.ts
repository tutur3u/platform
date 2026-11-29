import 'server-only';

import {
  parseSlidesContent,
  SLIDES_CONTENT_SCHEMA,
  SLIDES_CONTENT_SCHEMA_VERSION,
} from '@tuturuuu/office-slides-core/content';
import { parseMarkdownDeck } from '@tuturuuu/office-slides-core/markdown';
import {
  OFFICE_ASSIST_LIMITS,
  OfficeAssistError,
  type SlidesDeckCandidate,
  type SlidesDeckSlideCandidate,
  slidesDeckModelOutputSchema,
} from './contracts';

function normalizeNewlines(value: string): string {
  return value.replace(/\r\n?/g, '\n').trim();
}

function hasIsolatedSingleSection(source: string): boolean {
  const parsed = parseMarkdownDeck(source);
  return (
    parsed.length === 1 &&
    parsed[0] !== undefined &&
    parsed[0].markdown.trim().length > 0 &&
    parsed[0].speakerNotes === ''
  );
}

function buildValidatedDeckCandidate(
  candidate: {
    readonly title: string;
    readonly slides: ReadonlyArray<{
      readonly markdown: string;
      readonly speakerNotes?: string | undefined;
    }>;
  },
  index: number
): SlidesDeckCandidate | null {
  const slides: SlidesDeckSlideCandidate[] = [];

  for (const rawSlide of candidate.slides) {
    const markdown = normalizeNewlines(rawSlide.markdown);
    const speakerNotes = normalizeNewlines(rawSlide.speakerNotes ?? '');

    if (
      !markdown ||
      markdown.length > OFFICE_ASSIST_LIMITS.slides.maxSlideMarkdownChars ||
      speakerNotes.length > OFFICE_ASSIST_LIMITS.slides.maxSpeakerNotesChars
    ) {
      return null;
    }

    if (!hasIsolatedSingleSection(markdown)) {
      return null;
    }
    if (speakerNotes && !hasIsolatedSingleSection(speakerNotes)) {
      return null;
    }

    slides.push({ markdown, speakerNotes });
  }

  const deckMarkdown = slides
    .map((slide) =>
      slide.speakerNotes
        ? `${slide.markdown}\n\n<!-- notes -->\n\n${slide.speakerNotes}`
        : slide.markdown
    )
    .join('\n\n---\n\n');

  if (
    !deckMarkdown ||
    deckMarkdown.length > OFFICE_ASSIST_LIMITS.slides.maxDeckChars
  ) {
    return null;
  }

  const roundTripped = parseMarkdownDeck(deckMarkdown);
  if (
    roundTripped.length !== slides.length ||
    roundTripped.length > OFFICE_ASSIST_LIMITS.slides.maxSlides
  ) {
    return null;
  }

  const content = parseSlidesContent(
    SLIDES_CONTENT_SCHEMA,
    SLIDES_CONTENT_SCHEMA_VERSION,
    { markdown: deckMarkdown }
  );
  if (!content) {
    return null;
  }

  return {
    id: `slide-deck-${index + 1}`,
    title: candidate.title,
    markdown: deckMarkdown,
    content,
    slideCount: slides.length,
    slides,
  };
}

export function prepareSlidesDeckCandidates(
  rawOutput: unknown,
  maxCandidates: number
): SlidesDeckCandidate[] {
  const parsed = slidesDeckModelOutputSchema.safeParse(rawOutput);
  if (!parsed.success) {
    throw new OfficeAssistError('INVALID_OUTPUT', 502);
  }

  const candidates: SlidesDeckCandidate[] = [];
  const seenDecks = new Set<string>();

  for (const rawCandidate of parsed.data.candidates) {
    const validated = buildValidatedDeckCandidate(
      rawCandidate,
      candidates.length
    );
    if (!validated || seenDecks.has(validated.markdown)) continue;
    seenDecks.add(validated.markdown);
    candidates.push(validated);
    if (candidates.length >= maxCandidates) break;
  }

  if (candidates.length === 0) {
    throw new OfficeAssistError('INVALID_OUTPUT', 502);
  }

  return candidates;
}
