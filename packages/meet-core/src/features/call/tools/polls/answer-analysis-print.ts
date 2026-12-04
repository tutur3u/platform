import type { ProjectedPollAnalysis } from '@tuturuuu/realtime/meet/room-polls';
import { analysisBuckets, analysisSampled } from './answer-analysis-buckets';

export type AnalysisPrintLabels = {
  title: string;
  responses: string;
  generated: string;
  groups: string;
  unclassified: string;
  notInSample: string;
  misconceptions: string;
  strengths: string;
  gaps: string;
  trends: string;
  highlights: string;
  next: string;
  student: (number: number) => string;
};

const escape = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (char) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        char
      ]!
  );

const list = (title: string, items: readonly string[]) =>
  items.length
    ? `<h2>${escape(title)}</h2><ul>${items
        .map((item) => `<li>${escape(item)}</li>`)
        .join('')}</ul>`
    : '';

/**
 * A standalone document of one poll's Mira analysis for printing to PDF:
 * the question, how many answers were analysed, the generation time and
 * every non-empty section. Answers outside the sample the model read are
 * counted as not in sample, never as unclassified. Outstanding answers
 * carry a name only when a host revealed it, exactly as the card shows
 * them.
 */
export function analysisPrintDocument(input: {
  question: string;
  analysis: ProjectedPollAnalysis;
  generatedAt: string;
  locale: string;
  labels: AnalysisPrintLabels;
}) {
  const { analysis, labels } = input;
  const { data } = analysis;
  const { groups, unclassified, notInSample } = analysisBuckets(
    data.clusters,
    analysis.answerCount,
    analysisSampled(analysis)
  );
  const rows = [
    ...groups.map((group) => [group.label, group.count, group.description]),
    ...(unclassified ? [[labels.unclassified, unclassified, '']] : []),
    ...(notInSample ? [[labels.notInSample, notInSample, '']] : []),
  ] as Array<[string, number, string]>;
  const highlights = data.highlights.map(
    ({ responseId, reason }, index) =>
      `<li><blockquote>${escape(analysis.quotes[responseId] ?? '')}</blockquote><p><strong>${escape(
        analysis.authors[responseId] ?? labels.student(index + 1)
      )}</strong> · ${escape(reason)}</p></li>`
  );
  const body = [
    `<h1>${escape(labels.title)}</h1>`,
    `<p class="question">${escape(input.question)}</p>`,
    `<p class="meta">${escape(labels.responses)} · ${escape(labels.generated)} ${escape(input.generatedAt)}</p>`,
    `<p>${escape(data.summary)}</p>`,
    rows.length
      ? `<h2>${escape(labels.groups)}</h2><table>${rows
          .map(
            ([label, count, description]) =>
              `<tr><th>${escape(label)}</th><td>${count}</td><td>${escape(description)}</td></tr>`
          )
          .join('')}</table>`
      : '',
    list(
      labels.misconceptions,
      data.misconceptions.map(({ text }) => text)
    ),
    list(labels.strengths, data.strengths),
    list(labels.gaps, data.gaps),
    list(labels.trends, data.trends),
    highlights.length
      ? `<h2>${escape(labels.highlights)}</h2><ul class="quotes">${highlights.join('')}</ul>`
      : '',
    list(labels.next, data.nextSteps),
  ].join('');
  return `<!doctype html><html lang="${escape(input.locale)}"><head><meta charset="utf-8"><title>${escape(
    `${labels.title} · ${input.question}`
  )}</title><style>body{font:12pt/1.5 system-ui,sans-serif;margin:2cm;color:CanvasText;background:Canvas}h1{font-size:16pt;margin:0 0 .5em}h2{font-size:12pt;margin:1.2em 0 .4em}.question{font-weight:600}.meta{color:GrayText;font-size:10pt}table{border-collapse:collapse;width:100%}th,td{border-top:1px solid GrayText;padding:.3em .5em;text-align:left;vertical-align:top}td:nth-child(2){white-space:nowrap}.quotes{list-style:none;padding:0}blockquote{margin:0;padding-left:.8em;border-left:2px solid GrayText}</style></head><body>${body}</body></html>`;
}

/**
 * Sandbox tokens for the print frame. Without `allow-scripts` nothing in the
 * document can run; `allow-same-origin` lets this page call the frame's
 * `print()`, and `allow-modals` lets that call open the print dialog.
 */
export const PRINT_FRAME_SANDBOX = 'allow-modals allow-same-origin';

/**
 * Prints a document from a hidden, sandboxed frame, so the browser's own
 * print dialog offers Save as PDF for the analysis alone. The frame is
 * removed after.
 */
export function printDocument(html: string) {
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', PRINT_FRAME_SANDBOX);
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.style.position = 'fixed';
  frame.style.width = '0';
  frame.style.height = '0';
  frame.style.border = '0';
  frame.onload = () => {
    const view = frame.contentWindow;
    view?.addEventListener('afterprint', () => frame.remove(), { once: true });
    view?.focus();
    view?.print();
    setTimeout(() => frame.remove(), 60_000);
  };
  frame.srcdoc = html;
  document.body.append(frame);
}
