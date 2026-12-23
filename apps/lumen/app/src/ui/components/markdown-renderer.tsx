import { Checkbox } from '@tuturuuu/ui/checkbox';
import { code } from '@streamdown/code';
import { math } from '@streamdown/math';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { type ComponentProps, createContext, useContext, useMemo } from 'react';
import { defaultComponents, defaultRemarkPlugins, Streamdown, useIsCodeFenceIncomplete, type Components } from 'streamdown';
import { useI18n } from '../i18n';
import { useOneAtATime } from '../lib/one-at-a-time';
import { CITATION_HREF, markdownCitations } from './markdown-citations';
import { markdownBreaks } from './markdown-breaks';
import { markdownChanges } from './markdown-changes';
import { DAY_HREF, markdownDates } from './markdown-dates';
import { markdownLinks, RECORD_HREF } from './markdown-links';
import { DateText } from './date-text';
import { LinkedTitle } from './entry/linked-title';
import { CollectionIcon } from './collection-icon';
import { MermaidImage } from './mermaid-image';
import type { MarkdownProps } from './markdown';

const BASE_PLUGINS = { code, math };
const CITATION_PLUGINS = [...Object.values(defaultRemarkPlugins), markdownCitations];
const RECORD_PLUGINS = [...Object.values(defaultRemarkPlugins), markdownDates, markdownLinks, markdownBreaks];
/** What changed is found in the text as it is written, so its lines are broken afterwards. */
const COMPARED_PLUGINS = RECORD_PLUGINS.filter((plugin) => plugin !== markdownBreaks);
const defaultPre = defaultComponents.pre!;
const defaultCell = defaultComponents.td!;

type Node = { type: string; value?: string; children?: Node[] };
const words = (node: Node): string => node.value ?? (node.children ?? []).map(words).join('');
/** A date or an amount reads as one word. Longer text in a table still wraps. */
const isFigure = (text: string) => text.trim().length <= 24 && /\d/.test(text);

type CitationSource = Pick<MarkdownProps, 'onCitation' | 'citation' | 'streaming'>;

/**
 * Citations travel by context so the component map never changes: a new map would remount every
 * link when a message updates, dropping keyboard focus and closing an open preview.
 */
const Citations = createContext<CitationSource>({});

function CitationPill({ index }: { index: number }) {
  const { t } = useI18n();
  const { citation, onCitation, streaming } = useContext(Citations);
  const preview = useOneAtATime();
  const item = citation?.(index);
  // A number with no matching source stays readable text rather than a dead control.
  if (!item || !onCitation) {
    const label = streaming ? undefined : t('chat.missingSource', { n: index });
    return <span className="lumen-cite-missing" role={label ? 'img' : undefined} title={label} aria-label={label}>{index}</span>;
  }
  const pill = {
    type: 'button',
    className: 'lumen-cite',
    'aria-label': item.label,
    onClick: () => onCitation(index),
    children: <><CollectionIcon collection={item.collection} /><span>{index}</span></>,
  } satisfies ComponentProps<'button'>;
  if (!item.preview) return <button {...pill} data-citation={index} title={item.label} />;
  return (
    <Tooltip delayDuration={180} {...preview}>
      <TooltipTrigger {...pill} data-citation={index} onFocus={(event) => {
        // Focus handed back after a pointer closed the source should not open the preview again.
        if (!event.currentTarget.matches(':focus-visible')) event.preventDefault();
      }} />
      <TooltipContent className="chat-preview-surface" collisionPadding={12} sideOffset={6}>{item.preview}</TooltipContent>
    </Tooltip>
  );
}

const markdownComponents: Components = {
  a: ({ href, children }) => {
    if (href?.startsWith(CITATION_HREF)) return <CitationPill index={Number(href.slice(CITATION_HREF.length))} />;
    if (href?.startsWith(DAY_HREF)) return <DateText value={href.slice(DAY_HREF.length)} />;
    if (href?.startsWith(RECORD_HREF)) return <LinkedTitle title={decodeURIComponent(href.slice(RECORD_HREF.length))}>{children}</LinkedTitle>;
    // The Mac app has no status bar, so this is where the address can be seen before a click.
    return href
      ? <a className="break-words text-info underline" href={href} title={href} rel="noreferrer noopener" target="_blank">{children}</a>
      : <span>{children}</span>;
  },
  input: function MarkdownTask({ checked }) {
    const { t } = useI18n();
    return <Checkbox disabled checked={checked === true} aria-label={t('markdown.task')} className="mr-1.5 align-text-bottom" />;
  },
  img: ({ alt }) => alt ? <span className="text-muted-foreground">{alt}</span> : null,
  td: function MarkdownCell({ node, ...props }) {
    const DefaultCell = defaultCell;
    return <DefaultCell node={node} {...props} className={node && isFigure(words(node as Node)) ? 'whitespace-nowrap' : undefined} />;
  },
  pre: function MarkdownPre({ node, ...props }) {
    const incomplete = useIsCodeFenceIncomplete();
    const code = node?.children.find((child) =>
      child.type === 'element' && child.tagName === 'code' && String(child.properties.className).includes('language-mermaid'));
    if (code?.type === 'element' && !incomplete) {
      const source = code.children.map((child) => child.type === 'text' ? child.value : '').join('');
      return <MermaidImage source={source} />;
    }
    const DefaultPre = defaultPre;
    return <DefaultPre node={node} {...props} />;
  },
};

/** Changed words are told apart by a line as well as by colour. */
const changeComponents: Components = {
  ...markdownComponents,
  ins: ({ children }) => <ins className="lumen-added">{children}</ins>,
  del: ({ children }) => <del className="lumen-removed">{children}</del>,
};

const LINK_SAFETY = { enabled: false };
const webUrl = (url: string) => /^https?:\/\//i.test(url) ? url : undefined;
const webOrDayUrl = (url: string) => /^#lumen-(?:day-\d{4}-\d{2}-\d{2}|record-[\w%.!~*'()-]+)$/.test(url) ? url : webUrl(url);
const webOrCitationUrl = (url: string) => /^#lumen-source-\d{1,3}$/.test(url) ? url : webUrl(url);

export default function MarkdownRenderer({ text, streaming, onCitation, citation, record, changes }: MarkdownProps) {
  const { t } = useI18n();
  const cites = Boolean(onCitation || citation);
  const citations = useMemo(() => ({ onCitation, citation, streaming }), [onCitation, citation, streaming]);
  const { other, side, whole } = changes ?? {};
  const comparing = useMemo(() => other === undefined ? undefined : [...COMPARED_PLUGINS, [markdownChanges, { other, side, whole }], markdownBreaks] as typeof RECORD_PLUGINS, [other, side, whole]);
  const translations = useMemo(() => ({ close: t('app.close'), copied: t('markdown.copied') }), [t]);

  return (
    <Citations value={citations}>
      <Streamdown
        className={`lumen-markdown min-w-0 break-words text-sm ${record ? 'lumen-record-text' : ''}`}
        mode={streaming ? 'streaming' : 'static'}
        isAnimating={streaming}
        components={comparing ? changeComponents : markdownComponents}
        remarkPlugins={comparing ?? (cites ? CITATION_PLUGINS : record ? RECORD_PLUGINS : undefined)}
        plugins={BASE_PLUGINS}
        controls={false}
        skipHtml
        linkSafety={LINK_SAFETY}
        urlTransform={cites ? webOrCitationUrl : record ? webOrDayUrl : webUrl}
        translations={translations}
      >
        {text}
      </Streamdown>
    </Citations>
  );
}
