import type { ReviewCardItem, ReviewCardLabels } from '@tuturuuu/research-ui';
import type { ReviewDecision } from '@tuturuuu/research-core';
import type { ResearchMessages } from '../../i18n';
import type { ReviewLane, ReviewQueueItem } from '../../lib/ports/types';
import { confidencePercent } from '../../lib/review-model';

type Format = (
  template: string,
  values: Record<string, number | string>
) => string;

/** Words the shared Review card needs, in the reader's language. */
export function reviewCardLabels(
  m: ResearchMessages,
  f: Format,
  item: ReviewQueueItem,
  lane: ReviewLane,
  place: {
    position: number;
    total: number;
    revisiting: boolean;
    prior: ReviewDecision | null;
  }
): ReviewCardLabels {
  const copy = m.review;
  return {
    ...(place.prior && {
      prior: {
        answer: priorAnswerText(m, f, place.prior),
        change: copy.change,
        forward: copy.forward,
      },
    }),
    position: place.revisiting
      ? copy.revisit
      : f(lane === 'facts' ? copy.position_fact : copy.position_idea, {
          position: place.position,
          total: place.total,
        }),
    confidence: f(copy.confidence, {
      percent: confidencePercent(item.confidence),
    }),
    whyUnsure: item.uncertainty
      ? f(copy.why, { reason: copy.reasons[item.uncertainty] })
      : null,
    source: {
      location: f(copy.location, {
        file: item.excerpt.fileName,
        page: item.excerpt.page,
      }),
      openFile: copy.open_file,
      excerpt: copy.excerpt,
    },
    answers: copy.answers,
    answerGroup: copy.answer_group,
    fix: copy.fix,
  };
}

/** The card's item: the excerpt keeps only spans on the shown page. */
export function reviewCardItem(item: ReviewQueueItem): ReviewCardItem {
  const { excerpt } = item;
  return {
    id: `${item.target.kind}:${item.target.id}`,
    claim: item.claim,
    confidence: item.confidence,
    source: {
      fileName: excerpt.fileName,
      page: excerpt.page,
      text: excerpt.text,
      spans: excerpt.spans.filter(
        (span) =>
          span.fileId === excerpt.documentId && span.page === excerpt.page
      ),
      href: excerpt.href,
    },
  };
}

/** The earlier answer in words, for a revisited card. */
export function priorAnswerText(
  m: ResearchMessages,
  f: Format,
  decision: ReviewDecision
): string {
  const copy = m.review;
  if (decision.status === 'corrected')
    return f(copy.prior_fixed, { value: decision.correctedValue });
  return f(copy.prior, { answer: copy.answers[decision.status] });
}
