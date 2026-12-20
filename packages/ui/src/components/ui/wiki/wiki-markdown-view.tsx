'use client';

import { code } from '@streamdown/code';
import { createMathPlugin } from '@streamdown/math';
import { mermaid } from '@streamdown/mermaid';
import { cn } from '@tuturuuu/utils/format';
import {
  type HastNode,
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

function withAllowedLinkTarget(sanitizePlugin: Pluggable): Pluggable {
  if (!Array.isArray(sanitizePlugin) || sanitizePlugin.length < 2) {
    return sanitizePlugin;
  }
  const [plugin, schema, ...rest] = sanitizePlugin as [
    unknown,
    { attributes?: Record<string, unknown[]> } | undefined,
    ...unknown[],
  ];
  const anchorAttributes = schema?.attributes?.a ?? [];
  return [
    plugin,
    {
      ...schema,
      attributes: {
        ...schema?.attributes,
        a: [...anchorAttributes, ['target', '_blank', '_self']],
      },
    },
    ...rest,
  ] as Pluggable;
}

const FIXED_GUARD_ORIGIN = 'https://wiki-guard.invalid';
const EXPLICIT_HTTP_SCHEME = /^https?:\/\//i;
const URL_CONTROL_NOISE =
  /[\t\n\r]|%(?:09|0a|0d)|&#(?:0*(?:9|10|13)|x0*(?:9|a|d));?/giu;
const NETWORK_PATH_PREFIX = /^(?:\/|\\|%2f|%5c){2}/iu;

/**
 * Returns true when `raw` is a protocol-relative or network-path URL,
 * including ASCII TAB/LF/CR control obfuscations (`/\t/`, `/\n/`, `/\r/`,
 * HTML entity and percent-encoded forms), encoded slashes (`/%2F/`, `/%5C/`),
 * and backslash variants (`/\`, `\/`, `\\`).
 */
export function isUnsafeNetworkPathUrl(raw: string): boolean {
  const stripped = raw
    .replace(URL_CONTROL_NOISE, '')
    .replace(/^[\u0000-\u0020]+|[\u0000-\u0020]+$/gu, '');
  if (!stripped) return false;
  if (EXPLICIT_HTTP_SCHEME.test(stripped)) return false;
  if (NETWORK_PATH_PREFIX.test(stripped)) return true;
  if (stripped.startsWith('/') || stripped.startsWith('\\')) {
    try {
      if (new URL(stripped, FIXED_GUARD_ORIGIN).origin !== FIXED_GUARD_ORIGIN) {
        return true;
      }
    } catch {
      return true;
    }
    try {
      if (new URL(raw, FIXED_GUARD_ORIGIN).origin !== FIXED_GUARD_ORIGIN) {
        return true;
      }
    } catch {
      return true;
    }
  }
  return false;
}

/**
 * Runs immediately after `rehype-sanitize` and before `rehype-harden`:
 * 1. Drops protocol-relative / network-path `href`/`src` values (including
 *    control-character and backslash obfuscations) before `rehype-harden` can
 *    normalize them into app-relative paths.
 * 2. Records explicit sanitized `target="_blank"` on raw HTML anchors so
 *    author-specified blank targets stay distinct from default links.
 */
function rehypeWikiPreHardenGuard() {
  const visit = (node: HastNode) => {
    if (node.type === 'element' && node.properties) {
      if (node.tagName === 'a') {
        const href = node.properties.href;
        if (typeof href === 'string' && isUnsafeNetworkPathUrl(href)) {
          delete node.properties.href;
          delete node.properties.target;
          delete node.properties.dataWikiTarget;
        } else if (node.properties.target === '_blank') {
          node.properties.dataWikiTarget = '_blank';
        }
      } else if (node.tagName === 'img') {
        const src = node.properties.src;
        if (typeof src === 'string' && isUnsafeNetworkPathUrl(src)) {
          delete node.properties.src;
        }
      }
    }
    for (const child of node.children ?? []) visit(child);
  };
  return (tree: HastNode) => visit(tree);
}

const sanitizedDefaultRehypePlugins: Pluggable[] = [];
for (const [name, plugin] of Object.entries(defaultRehypePlugins)) {
  if (name === 'sanitize') {
    sanitizedDefaultRehypePlugins.push(
      withAllowedLinkTarget(plugin),
      rehypeWikiPreHardenGuard as Pluggable
    );
  } else {
    sanitizedDefaultRehypePlugins.push(plugin);
  }
}

/**
 * Streamdown's defaults (raw HTML -> rehype-sanitize -> rehype-harden) run
 * first, so the wiki transforms only ever see sanitized trees.
 */
const rehypePlugins: Pluggable[] = [
  ...sanitizedDefaultRehypePlugins,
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

type AnchorProps = ComponentProps<'a'> &
  ExtraProps & { 'data-wiki-target'?: string };
type ImageProps = ComponentProps<'img'> & ExtraProps;

function createComponents(
  internalPrefixes: readonly string[],
  linkComponent?: WikiLinkComponent,
  onInternalLinkClick?: WikiLinkClickHandler,
  resolveHref?: (href: string) => string
): Components {
  const guard = (value: unknown) =>
    typeof value === 'string' && !isUnsafeNetworkPathUrl(value)
      ? safeWikiRenderHref(value, internalPrefixes)
      : null;

  return {
    a: ({
      node,
      href,
      children,
      className,
      target: _target,
      rel: _rel,
      'data-wiki-target': dataWikiTarget,
      onClick,
      ...props
    }: AnchorProps) => {
      const safe = guard(href);
      if (!safe) return <span className={className}>{children}</span>;
      const external = isExternal(safe);
      const explicitBlank =
        dataWikiTarget === '_blank' ||
        node?.properties?.dataWikiTarget === '_blank';
      const openInNewTab = external || explicitBlank;
      const resolvedHref = !external && resolveHref ? resolveHref(safe) : safe;
      const linkClassName = cn(
        'font-medium text-primary underline underline-offset-4 hover:opacity-80',
        className
      );
      if (
        !openInNewTab &&
        linkComponent &&
        isRouterManagedWikiHref(resolvedHref)
      ) {
        const LinkElement = linkComponent;
        return (
          <LinkElement
            {...props}
            className={linkClassName}
            href={resolvedHref}
            onClick={(event) => {
              onClick?.(event);
              if (onInternalLinkClick && isPlainLeftClick(event)) {
                onInternalLinkClick(resolvedHref, event);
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
          href={resolvedHref}
          onClick={onClick}
          {...(external
            ? {
                rel: 'noopener noreferrer nofollow ugc',
                target: '_blank',
              }
            : openInNewTab
              ? {
                  rel: 'noopener noreferrer',
                  target: '_blank',
                }
              : {})}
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
      const bare = bareEmbedHref(node);
      const safe = bare ? guard(bare) : null;
      if (safe && isExternal(safe) && wikiEmbedFor(safe))
        return <WikiEmbed href={safe} />;
      return <p className={className}>{children}</p>;
    },
    blockquote: ({
      node,
      children,
      className,
      ...props
    }: ComponentProps<'blockquote'> & ExtraProps) => {
      const callout =
        (props as Record<string, unknown>)['data-callout'] ??
        node?.properties?.dataCallout;
      if (isWikiCalloutKind(callout)) {
        return <WikiCallout kind={callout}>{children}</WikiCallout>;
      }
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
  };
}

/**
 * Renders pre-rewritten Markdown in the browser with Streamdown's syntax, math
 * and Mermaid plugins while enforcing the Wiki URL allowlist and callout UI.
 */
export function WikiMarkdownView({
  markdown,
  internalPrefixes,
  className,
  variant = 'page',
  linkComponent,
  onInternalLinkClick,
  resolveHref,
}: {
  markdown: string;
  internalPrefixes: readonly string[];
  className?: string;
  variant?: WikiMarkdownVariant;
  linkComponent?: WikiLinkComponent;
  onInternalLinkClick?: WikiLinkClickHandler;
  /** Optional hook to normalize internal hrefs (e.g. legacy Web Wiki paths) before routing. */
  resolveHref?: (href: string) => string;
}) {
  const compact = variant === 'compact';
  const prefixKey = internalPrefixes.join('\0');
  const components = useMemo(
    () =>
      createComponents(
        prefixKey ? prefixKey.split('\0') : [],
        linkComponent,
        onInternalLinkClick,
        resolveHref
      ),
    [prefixKey, linkComponent, onInternalLinkClick, resolveHref]
  );

  return (
    <div
      className={cn(
        'wiki-markdown min-w-0 max-w-none text-foreground',
        compact
          ? 'text-sm leading-6 [&_:is(h1,h2,h3,h4,h5,h6)]:font-semibold [&_:is(h1,h2,h3,h4,h5,h6)]:text-sm [&_img]:max-h-80'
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
      >
        {markdown}
      </Streamdown>
    </div>
  );
}
