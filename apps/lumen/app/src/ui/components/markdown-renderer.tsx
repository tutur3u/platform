import { code } from '@streamdown/code';
import { math } from '@streamdown/math';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { type ComponentProps, createContext, useContext, useMemo } from 'react';
import { defaultComponents, defaultRemarkPlugins, Streamdown, useIsCodeFenceIncomplete, type Components } from 'streamdown';
import { useI18n } from '../i18n';
import { CITATION_HREF, markdownCitations } from './markdown-citations';
import { CollectionIcon } from './collection-icon';
import { MermaidImage } from './mermaid-image';
import type { MarkdownProps } from './markdown';

const BASE_PLUGINS = { code, math };
const CITATION_PLUGINS = [...Object.values(defaultRemarkPlugins), markdownCitations];
const defaultPre = defaultComponents.pre!;

type CitationSource = Pick<MarkdownProps, 'onCitation' | 'citation' | 'streaming'>;

/**
 * Citations travel by context so the component map never changes: a new map would remount every
 * link when a message updates, dropping keyboard focus and closing an open preview.
 */
const Citations = createContext<CitationSource>({});

function CitationPill({ index }: { index: number }) {
  const { t } = useI18n();
  const { citation, onCitation, streaming } = useContext(Citations);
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
    <Tooltip delayDuration={180}>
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
    return href
      ? <a className="break-words text-info underline" href={href} rel="noreferrer noopener" target="_blank">{children}</a>
      : <span>{children}</span>;
  },
  input: function MarkdownTask({ checked }) {
    const { t } = useI18n();
    return <input type="checkbox" disabled checked={checked} aria-label={t('markdown.task')} />;
  },
  img: ({ alt }) => alt ? <span className="text-muted-foreground">{alt}</span> : null,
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

const LINK_SAFETY = { enabled: false };
const webUrl = (url: string) => /^https?:\/\//i.test(url) ? url : undefined;
const webOrCitationUrl = (url: string) => /^#lumen-source-\d{1,3}$/.test(url) ? url : webUrl(url);

export default function MarkdownRenderer({ text, streaming, onCitation, citation }: MarkdownProps) {
  const { t } = useI18n();
  const cites = Boolean(onCitation || citation);
  const citations = useMemo(() => ({ onCitation, citation, streaming }), [onCitation, citation, streaming]);
  const translations = useMemo(() => ({ close: t('app.close'), copied: t('markdown.copied') }), [t]);

  return (
    <Citations value={citations}>
      <Streamdown
        className="lumen-markdown min-w-0 break-words text-sm"
        mode={streaming ? 'streaming' : 'static'}
        isAnimating={streaming}
        components={markdownComponents}
        remarkPlugins={cites ? CITATION_PLUGINS : undefined}
        plugins={BASE_PLUGINS}
        controls={false}
        skipHtml
        linkSafety={LINK_SAFETY}
        urlTransform={cites ? webOrCitationUrl : webUrl}
        translations={translations}
      >
        {text}
      </Streamdown>
    </Citations>
  );
}
