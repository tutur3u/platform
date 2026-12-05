import { ExternalLink, FileText } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { cn } from '@tuturuuu/utils/format';
import { safeExternalHref } from './safe-href';
import { excerptAroundSpans, type SpanRange } from './spans';

export interface ReviewSource {
  fileName: string;
  /** One-based page in the normalized document. */
  page: number;
  /** The page's text, as extracted. Rendered as plain text only. */
  text: string;
  /** Zero-based UTF-16 ranges into `text`, end exclusive. */
  spans: readonly SpanRange[];
  /** Where the original file opens; only http(s) targets become a link. */
  href?: string | null;
}

export interface SourceSnippetLabels {
  /** For example "onboarding_form_0233.pdf · page 1". */
  location: string;
  openFile: string;
  /** Accessible name of the excerpt region. */
  excerpt: string;
}

// Alternating tones tell neighbouring highlights apart.
const HIGHLIGHT_TONES = [
  'bg-info/15 text-foreground',
  'bg-warning/20 text-foreground',
] as const;

/** The source passage with the exact words behind a claim highlighted. */
export function SourceSnippet({
  source,
  labels,
}: {
  source: ReviewSource;
  labels: SourceSnippetLabels;
}) {
  const excerpt = excerptAroundSpans(source.text, source.spans);
  const href = safeExternalHref(source.href);
  return (
    <figure
      aria-label={labels.excerpt}
      className="m-0 flex flex-col gap-1.5 rounded-xl bg-muted p-3.5"
    >
      <figcaption className="flex min-w-0 items-center gap-1.5 text-muted-foreground text-xs">
        <FileText aria-hidden className="size-3.5 shrink-0" />
        <span className="min-w-0 flex-1 truncate">{labels.location}</span>
        {href ? (
          <Button asChild variant="ghost" size="xs">
            <a href={href} target="_blank" rel="noopener noreferrer nofollow">
              {labels.openFile}
              <ExternalLink aria-hidden />
            </a>
          </Button>
        ) : null}
      </figcaption>
      <p
        data-slot="source-text"
        className="m-0 whitespace-pre-wrap break-words text-base leading-7"
      >
        {excerpt.clippedStart ? <span aria-hidden>… </span> : null}
        {excerpt.segments.map((segment) =>
          segment.highlight === null ? (
            segment.text
          ) : (
            <mark
              key={segment.start}
              data-start={segment.start}
              data-end={segment.end}
              className={cn(
                'rounded-md px-1 font-semibold',
                HIGHLIGHT_TONES[segment.highlight % HIGHLIGHT_TONES.length]
              )}
            >
              {segment.text}
            </mark>
          )
        )}
        {excerpt.clippedEnd ? <span aria-hidden> …</span> : null}
      </p>
    </figure>
  );
}
