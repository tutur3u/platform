'use client';

import { code } from '@streamdown/code';
import { createMathPlugin } from '@streamdown/math';
import { mermaid } from '@streamdown/mermaid';
import { cn } from '@tuturuuu/utils/format';
import {
  rehypeWikiCallouts,
  rehypeWikiDropEmptyTableHead,
  rehypeWikiHeadingIds,
  rehypeWikiIsolateUserContent,
  safeWikiRenderHref,
  wikiEmbedFor,
} from '@tuturuuu/wiki-core/source';
import 'katex/dist/katex.min.css';
import { type ComponentProps, useMemo } from 'react';
import {
  type Components,
  defaultRehypePlugins,
  type ExtraProps,
  Streamdown,
} from 'streamdown';
import { isWikiCalloutKind, WikiCallout } from './wiki-callout';
import { bareEmbedHref, WikiEmbed } from './wiki-embed';
import {
  isPlainLeftClick,
  type WikiLinkClickHandler,
  type WikiLinkComponent,
} from './wiki-link';

const plugins = {
  code,
  math: createMathPlugin({ singleDollarTextMath: false }),
  mermaid,
};

type Pluggable = NonNullable<
  ComponentProps<typeof Streamdown>['rehypePlugins']
>[number];

/**
 * Streamdown's defaults (raw HTML -> rehype-sanitize -> rehype-harden) run
 * first, so the wiki transforms only ever see sanitized trees.
 */
const rehypePlugins: Pluggable[] = [
  ...Object.values(defaultRehypePlugins),
  rehypeWikiIsolateUserContent as Pluggable,
  rehypeWikiHeadingIds as Pluggable,
  rehypeWikiCallouts as Pluggable,
  rehypeWikiDropEmptyTableHead as Pluggable,
];

/** Comments and other inline snippets: no heading anchors that could collide with the page's. */
const compactRehypePlugins: Pluggable[] = rehypePlugins.filter(
  (plugin) => plugin !== rehypeWikiHeadingIds
);

export type WikiMarkdownVariant = 'page' | 'compact';

function isExternal(href: string) {
  return /^https?:\/\//i.test(href);
}

/** True for same-origin Wiki page routes that should navigate client-side. */
export function isRouterManagedWikiHref(href: string): boolean {
  if (!href.startsWith('/') || href.startsWith('//')) return false;
  if (href.startsWith('/api/')) return false;
  if (/\/assets\/[0-9a-f]{64}(?:$|[?#])/i.test(href)) return false;
  return true;
}

type AnchorProps = ComponentProps<'a'> & ExtraProps;
type ImageProps = ComponentProps<'img'> & ExtraProps;

function createComponents(
  internalPrefixes: readonly string[],
  linkComponent?: WikiLinkComponent,
  onInternalLinkClick?: WikiLinkClickHandler
): Components {
  const guard = (value: unknown) =>
    typeof value === 'string'
      ? safeWikiRenderHref(value, internalPrefixes)
      : null;

  return {
    a: ({
      node: _node,
      href,
      children,
      className,
      target: _target,
      rel: _rel,
      onClick,
      ...props
    }: AnchorProps) => {
      const safe = guard(href);
      if (!safe) return <span className={className}>{children}</span>;
      const external = isExternal(safe);
      const linkClassName = cn(
        'font-medium text-primary underline underline-offset-4 hover:opacity-80',
        className
      );
      if (!external && linkComponent && isRouterManagedWikiHref(safe)) {
        const LinkElement = linkComponent;
        return (
          <LinkElement
            {...props}
            className={linkClassName}
            href={safe}
            onClick={(event) => {
              onClick?.(event);
              if (onInternalLinkClick && isPlainLeftClick(event)) {
                onInternalLinkClick(safe, event);
              }
            }}
          >
            {children}
          </LinkElement>
        );
      }
      return (
        <a
          {...props}
          className={linkClassName}
          href={safe}
          onClick={onClick}
          {...(external && {
            rel: 'noopener noreferrer nofollow ugc',
            target: '_blank',
          })}
        >
          {children}
        </a>
      );
    },
    img: ({ node: _node, src, alt, title }: ImageProps) => {
      const safe = guard(src);
      if (!safe) return <span>{alt}</span>;
      return (
        // oxlint-disable-next-line nextjs/no-img-element -- user-authored Markdown images have unknown dimensions and hosts
        <img
          alt={alt ?? ''}
          className="my-4 h-auto max-w-full rounded-lg border"
          decoding="async"
          loading="lazy"
          referrerPolicy="no-referrer"
          src={safe}
          title={title}
        />
      );
    },
    p: ({ node, children, className }: ComponentProps<'p'> & ExtraProps) => {
      const href = bareEmbedHref(node);
      const safe = href ? guard(href) : null;
      if (safe && isExternal(safe) && wikiEmbedFor(safe))
        return <WikiEmbed href={safe} />;
      return <p className={className}>{children}</p>;
    },
    blockquote: ({
      node: _node,
      children,
      className,
      ...props
    }: ComponentProps<'blockquote'> & ExtraProps) => {
      const kind = (props as Record<string, unknown>)['data-callout'];
      if (isWikiCalloutKind(kind))
        return <WikiCallout kind={kind}>{children}</WikiCallout>;
      return (
        <blockquote
          className={cn(
            'my-4 border-l-4 border-border pl-4 text-muted-foreground',
            className
          )}
        >
          {children}
        </blockquote>
      );
    },
  } as Components;
}

export function WikiMarkdownView({
  markdown,
  internalPrefixes,
  linkComponent,
  onInternalLinkClick,
  className,
  variant = 'page',
}: {
  markdown: string;
  internalPrefixes: readonly string[];
  linkComponent?: WikiLinkComponent;
  onInternalLinkClick?: WikiLinkClickHandler;
  className?: string;
  variant?: WikiMarkdownVariant;
}) {
  const compact = variant === 'compact';
  const prefixKey = internalPrefixes.join('\u0000');
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- keyed by value, not array identity
  const components = useMemo(
    () =>
      createComponents(internalPrefixes, linkComponent, onInternalLinkClick),
    [prefixKey, linkComponent, onInternalLinkClick]
  );
  return (
    <div
      className={cn(
        'wiki-markdown min-w-0 max-w-none text-foreground',
        compact
          ? 'text-sm leading-6 [&_:is(h1,h2,h3,h4,h5,h6)]:text-sm [&_:is(h1,h2,h3,h4,h5,h6)]:font-semibold [&_img]:max-h-80'
          : 'leading-7 [&_:is(h1,h2,h3,h4,h5,h6)]:scroll-mt-24',
        className
      )}
    >
      <Streamdown
        components={components}
        controls={{ code: !compact, mermaid: !compact, table: !compact }}
        linkSafety={{ enabled: false }}
        mode="static"
        parseIncompleteMarkdown={false}
        plugins={plugins}
        rehypePlugins={compact ? compactRehypePlugins : rehypePlugins}
        urlTransform={(url) => safeWikiRenderHref(url, internalPrefixes)}
      >
        {markdown}
      </Streamdown>
    </div>
  );
}
