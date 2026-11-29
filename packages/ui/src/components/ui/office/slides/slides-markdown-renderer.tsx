import { MemoizedReactMarkdown } from '@tuturuuu/ui/markdown';
import { cn } from '@tuturuuu/utils/format';
import type { ComponentProps } from 'react';
import remarkGfm from 'remark-gfm';
import type {
  SlidesDeckSlide,
  SlidesRenderContext,
  SlidesRenderSurface,
  SlidesSlideRenderer,
} from './types';

type Components = NonNullable<
  ComponentProps<typeof MemoizedReactMarkdown>['components']
>;

const remarkPlugins = [remarkGfm];

const contentComponents: Components = {
  h1: ({ node: _node, ...props }) => (
    <h1 className="font-semibold text-[2.2em] leading-tight" {...props} />
  ),
  h2: ({ node: _node, ...props }) => (
    <h2 className="font-semibold text-[1.6em] leading-tight" {...props} />
  ),
  h3: ({ node: _node, ...props }) => (
    <h3 className="font-semibold text-[1.25em] leading-snug" {...props} />
  ),
  ul: ({ node: _node, ...props }) => (
    <ul className="list-disc space-y-[0.3em] ps-[1.2em]" {...props} />
  ),
  ol: ({ node: _node, ...props }) => (
    <ol className="list-decimal space-y-[0.3em] ps-[1.2em]" {...props} />
  ),
  blockquote: ({ node: _node, ...props }) => (
    <blockquote
      className="border-border border-s-4 ps-[0.8em] text-muted-foreground"
      {...props}
    />
  ),
  pre: ({ node: _node, ...props }) => (
    <pre
      className="overflow-hidden rounded-md bg-muted p-[0.6em] text-[0.8em]"
      {...props}
    />
  ),
  code: ({ node: _node, className, ...props }) => (
    <code
      className={cn('rounded bg-muted px-[0.2em] font-mono', className)}
      {...props}
    />
  ),
  table: ({ node: _node, ...props }) => (
    <table className="w-full border-collapse text-[0.85em]" {...props} />
  ),
  th: ({ node: _node, ...props }) => (
    <th className="border border-border px-[0.4em] text-start" {...props} />
  ),
  td: ({ node: _node, ...props }) => (
    <td className="border border-border px-[0.4em]" {...props} />
  ),
  img: ({ node: _node, alt, ...props }) => (
    // Slide images come from deck-authored URLs that next/image cannot vet.
    // oxlint-disable-next-line nextjs/no-img-element
    <img
      alt={alt ?? ''}
      loading="lazy"
      referrerPolicy="no-referrer"
      className="max-h-[60%] max-w-full object-contain"
      {...props}
    />
  ),
};

const interactiveComponents: Components = {
  ...contentComponents,
  a: ({ node: _node, ...props }) => (
    <a
      className="text-primary underline underline-offset-2"
      target="_blank"
      rel="noopener noreferrer"
      {...props}
    />
  ),
};

/** Thumbnails sit inside buttons, so links render as plain text there. */
const staticComponents: Components = {
  ...contentComponents,
  a: ({ node: _node, href: _href, ...props }) => (
    <span className="text-primary underline underline-offset-2" {...props} />
  ),
};

const interactiveSurfaces = new Set<SlidesRenderSurface>([
  'preview',
  'presenter-current',
]);

export interface SlidesMarkdownSlideProps {
  slide: SlidesDeckSlide;
  context: SlidesRenderContext;
  className?: string;
}

/**
 * Renders slide Markdown without raw HTML; `react-markdown` drops unsafe
 * URL schemes. Type scales with the slide width so every surface matches.
 */
export function SlidesMarkdownSlide({
  slide,
  context,
  className,
}: SlidesMarkdownSlideProps) {
  const interactive = interactiveSurfaces.has(context.surface);
  return (
    <div
      aria-hidden={interactive ? undefined : true}
      className={cn('@container absolute inset-0', className)}
    >
      <div className="flex h-full flex-col justify-center gap-[0.6em] overflow-hidden p-[6cqw] text-[length:2.6cqw] leading-normal">
        {/* MemoizedReactMarkdown only compares children, so key by surface interactivity. */}
        <MemoizedReactMarkdown
          key={interactive ? 'interactive' : 'static'}
          remarkPlugins={remarkPlugins}
          skipHtml
          components={interactive ? interactiveComponents : staticComponents}
        >
          {slide.markdown}
        </MemoizedReactMarkdown>
      </div>
    </div>
  );
}

/** Default renderer for `SlidesEditor`, `SlidesPresenter` and print. */
export const renderSlidesMarkdown: SlidesSlideRenderer = (slide, context) => (
  <SlidesMarkdownSlide slide={slide} context={context} />
);
