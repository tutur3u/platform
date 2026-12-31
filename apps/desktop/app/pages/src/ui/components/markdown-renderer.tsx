import { useQuery } from '@tanstack/react-query';
import { Table2, Workflow } from '@tuturuuu/icons/lucide';
import { Checkbox } from '@tuturuuu/ui/checkbox';
import { code } from '@streamdown/code';
import { math } from '@streamdown/math';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import {
  type ComponentProps,
  createContext,
  type FocusEvent,
  type MouseEvent,
  type ReactNode,
  useContext,
  useMemo,
} from 'react';
import {
  defaultComponents,
  defaultRemarkPlugins,
  Streamdown,
  useIsCodeFenceIncomplete,
  type Components,
} from 'streamdown';
import { withoutHtml } from '../routes/cms/without-html';
import { ApiError } from '../api';
import { useI18n } from '../i18n';
import { useOneAtATime } from '../lib/one-at-a-time';
import { ArtifactContext, ArtifactFrame } from './artifact-frame';
import { CITATION_HREF, markdownCitations } from './markdown-citations';
import { markdownBreaks } from './markdown-breaks';
import { markdownChanges } from './markdown-changes';
import { DAY_HREF, markdownDates } from './markdown-dates';
import { markdownLinks, RECORD_HREF } from './markdown-links';
import { Link } from '@tanstack/react-router';
import { markdownMentions, mentioned } from './markdown-mentions';
import { markdownNames, namedSource } from './markdown-names';
import { DateText } from './date-text';
import { recordQuery } from './conversation-record';
import { LinkedTitle } from './entry/linked-title';
import { CollectionIcon } from './collection-icon';
import { diagramTitle, MermaidImage } from './mermaid-image';
import type { MarkdownProps } from './markdown';

const BASE_PLUGINS = { code, math };
const TEXT_PLUGINS = [...Object.values(defaultRemarkPlugins), withoutHtml];
const CITATION_PLUGINS = [...TEXT_PLUGINS, markdownCitations];
const RECORD_PLUGINS = [
  ...TEXT_PLUGINS,
  markdownDates,
  markdownLinks,
  markdownBreaks,
];
/** What changed is found in the text as it is written, so its lines are broken afterwards. */
const COMPARED_PLUGINS = RECORD_PLUGINS.filter(
  (plugin) => plugin !== markdownBreaks
);
const defaultPre = defaultComponents.pre!;
const defaultCell = defaultComponents.td!;
const defaultTable = defaultComponents.table!;

type Node = {
  type: string;
  value?: string;
  tagName?: string;
  children?: Node[];
};
const words = (node: Node): string =>
  node.value ?? (node.children ?? []).map(words).join('');
const inside = (node: Node, name: string): Node[] =>
  (node.children ?? []).flatMap((child) =>
    child.tagName === name ? [child] : inside(child, name)
  );
/** Where it starts in the text, which is the same on every visit. */
const startOf = (node?: { position?: { start: { offset?: number } } }) =>
  node?.position?.start.offset ?? 0;
/** A date or an amount reads as one word. Longer text in a table still wraps. */
const isFigure = (text: string) => text.trim().length <= 24 && /\d/.test(text);

type CitationSource = Pick<
  MarkdownProps,
  | 'onCitation'
  | 'citation'
  | 'streaming'
  | 'mentions'
  | 'numbers'
  | 'pressable'
  | 'codeActions'
>;

/**
 * Citations travel by context so the component map never changes: a new map would remount every
 * link when a message updates, dropping keyboard focus and closing an open preview.
 */
const Citations = createContext<CitationSource>({});

function CitationPill({ index }: { index: number }) {
  const { t } = useI18n();
  const { citation, onCitation, streaming, numbers } = useContext(Citations);
  const preview = useOneAtATime();
  const item = citation?.(index);
  // Its sources aren't known before the answer is whole. Its number is.
  if (numbers && !item) return <span className="lumen-cite">{index}</span>;
  // A number with no matching source stays readable text rather than a dead control.
  if (!item || !onCitation) {
    const label = streaming ? undefined : t('chat.missingSource', { n: index });
    return (
      <span
        className="lumen-cite-missing"
        role={label ? 'img' : undefined}
        title={label}
        aria-label={label}
      >
        {index}
      </span>
    );
  }
  const pill = {
    type: 'button',
    className: 'lumen-cite',
    'aria-label': item.label,
    onClick: () => onCitation(index),
    children: (
      <>
        {!numbers && <CollectionIcon collection={item.collection} />}
        <span>{index}</span>
      </>
    ),
  } satisfies ComponentProps<'button'>;
  const wait = (event: FocusEvent<HTMLElement>) => {
    if (!event.currentTarget.matches(':focus-visible')) event.preventDefault();
  };
  if (item.href)
    return (
      <Tooltip delayDuration={180} {...preview}>
        <TooltipTrigger asChild onFocus={wait}>
          <a
            className="lumen-cite"
            href={item.href}
            data-citation={index}
            aria-label={item.label}
            rel="noreferrer noopener"
            target="_blank"
          >
            {index}
          </a>
        </TooltipTrigger>
        <TooltipContent
          className="max-w-sm"
          collisionPadding={12}
          sideOffset={6}
        >
          {item.preview ?? item.href}
        </TooltipContent>
      </Tooltip>
    );
  if (!item.preview)
    return <button {...pill} data-citation={index} title={item.label} />;
  return (
    <Tooltip delayDuration={180} {...preview}>
      <TooltipTrigger
        {...pill}
        data-citation={index}
        onFocus={(event) => {
          // Focus handed back after a pointer closed the source should not open the preview again.
          if (!event.currentTarget.matches(':focus-visible'))
            event.preventDefault();
        }}
      />
      <TooltipContent
        className="chat-preview-surface"
        collisionPadding={12}
        sideOffset={6}
      >
        {item.preview}
      </TooltipContent>
    </Tooltip>
  );
}

/** A tag in a person's own message. */
function Mention({ index, children }: { index: number; children: ReactNode }) {
  return useContext(Citations).mentions?.[index]?.show(children) ?? children;
}

/** The name of a cited record. A plain click does what its number does; the address is there for everything else.
 * Only words while the record is not known to be there, and again once it was deleted. */
function RecordName({
  index,
  children,
}: {
  index: number;
  children: ReactNode;
}) {
  const { citation, onCitation } = useContext(Citations);
  const preview = useOneAtATime();
  const item = citation?.(index);
  const id = item?.record?.id ?? '';
  const found = useQuery({
    ...recordQuery(id),
    enabled: Boolean(id && onCitation),
    staleTime: 30_000,
    retry: false,
    refetchOnWindowFocus: true,
  });
  const gone =
    found.error instanceof ApiError && found.error.code === 'not_found';
  if (!item?.collection || !onCitation || !found.data || gone) return children;
  const { collectionId } = found.data;
  const link = (
    <Link
      to="/c/$collectionId"
      params={{ collectionId }}
      search={{ record: id }}
      className="lumen-name"
      data-record-name={index}
      onClick={(event: MouseEvent) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
          return;
        event.preventDefault();
        onCitation(index);
      }}
    >
      {children}
    </Link>
  );
  if (!item.preview) return link;
  return (
    <Tooltip delayDuration={180} {...preview}>
      <TooltipTrigger
        asChild
        onFocus={(event) => {
          if (!event.currentTarget.matches(':focus-visible'))
            event.preventDefault();
        }}
      >
        {link}
      </TooltipTrigger>
      <TooltipContent
        className="chat-preview-surface"
        collisionPadding={12}
        sideOffset={6}
      >
        {item.preview}
      </TooltipContent>
    </Tooltip>
  );
}

/** What an answer says is no proof of an address. When a page of the web could have led it, only an address that was really found can be pressed. */
function Outside({ href, children }: { href: string; children: ReactNode }) {
  const { pressable } = useContext(Citations);
  if (pressable && !pressable.includes(href)) return <span>{children}</span>;
  // The Mac app has no status bar, so this is where the address can be seen before a click.
  return (
    <a
      className="break-words text-info underline"
      href={href}
      title={href}
      rel="noreferrer noopener"
      target="_blank"
    >
      {children}
    </a>
  );
}

const markdownComponents: Components = {
  a: ({ href, children }) => {
    if (href?.startsWith(CITATION_HREF))
      return (
        <>
          <CitationPill index={Number(href.slice(CITATION_HREF.length))} />
          <span className="lumen-cite-join" aria-hidden="true" />
        </>
      );
    const tag = mentioned(href);
    if (tag !== undefined) return <Mention index={tag}>{children}</Mention>;
    const named = namedSource(href);
    if (named !== undefined)
      return <RecordName index={named}>{children}</RecordName>;
    if (href?.startsWith(DAY_HREF))
      return <DateText value={href.slice(DAY_HREF.length)} />;
    if (href?.startsWith(RECORD_HREF))
      return (
        <LinkedTitle title={decodeURIComponent(href.slice(RECORD_HREF.length))}>
          {children}
        </LinkedTitle>
      );
    return href ? (
      <Outside href={href}>{children}</Outside>
    ) : (
      <span>{children}</span>
    );
  },
  input: function MarkdownTask({ checked }) {
    const { t } = useI18n();
    return (
      <Checkbox
        disabled
        checked={checked === true}
        aria-label={t('markdown.task')}
        className="mr-1.5 align-text-bottom"
      />
    );
  },
  img: ({ alt }) =>
    alt ? <span className="text-muted-foreground">{alt}</span> : null,
  td: function MarkdownCell({ node, ...props }) {
    const DefaultCell = defaultCell;
    return (
      <DefaultCell
        node={node}
        {...props}
        className={
          node && isFigure(words(node as Node))
            ? 'whitespace-nowrap'
            : undefined
        }
      />
    );
  },
  table: function MarkdownTable({ node, ...props }) {
    const { t } = useI18n();
    const DefaultTable = defaultTable;
    const table = <DefaultTable node={node} {...props} />;
    const answer = useContext(ArtifactContext);
    if (!answer || !node) return table;
    const columns = inside(node as Node, 'th')
      .map((cell) => words(cell).trim())
      .filter(Boolean);
    const rows = inside(node as Node, 'tr').length - 1;
    return (
      <ArtifactFrame
        id={`table-${(answer.at ?? 0) + startOf(node)}`}
        icon={Table2}
        title={columns.join(', ') || t('artifact.table')}
        note={t(rows === 1 ? 'artifact.row' : 'artifact.rows', { n: rows })}
      >
        {table}
      </ArtifactFrame>
    );
  },
  pre: function MarkdownPre({ node, ...props }) {
    const { t } = useI18n();
    const answer = useContext(ArtifactContext);
    const framed = answer !== null;
    const incomplete = useIsCodeFenceIncomplete();
    const { codeActions } = useContext(Citations);
    const code = node?.children.find(
      (child) =>
        child.type === 'element' &&
        child.tagName === 'code' &&
        String(child.properties.className).includes('language-mermaid')
    );
    if (code?.type === 'element' && !incomplete) {
      const source = code.children
        .map((child) => (child.type === 'text' ? child.value : ''))
        .join('');
      if (!framed) return <MermaidImage source={source} />;
      return (
        <ArtifactFrame
          id={`diagram-${(answer.at ?? 0) + startOf(node)}`}
          icon={Workflow}
          title={diagramTitle(source) ?? t('markdown.diagram')}
        >
          {(full) => (
            <MermaidImage source={source} framed={full ? 'full' : 'inline'} />
          )}
        </ArtifactFrame>
      );
    }
    const DefaultPre = defaultPre;
    const block = <DefaultPre node={node} {...props} />;
    if (!codeActions || !node || incomplete) return block;
    return (
      <div className="chat-code">
        {block}
        {codeActions(words(node as Node).replace(/\n$/, ''))}
      </div>
    );
  },
};

/** Changed words are told apart by a line as well as by colour. */
const changeComponents: Components = {
  ...markdownComponents,
  ins: ({ children }) => <ins className="lumen-added">{children}</ins>,
  del: ({ children }) => <del className="lumen-removed">{children}</del>,
};

const LINK_SAFETY = { enabled: false };
const webUrl = (url: string) => (/^https?:\/\//i.test(url) ? url : undefined);
const webOrDayUrl = (url: string) =>
  /^#lumen-(?:day-\d{4}-\d{2}-\d{2}|record-[\w%.!~*'()-]+)$/.test(url)
    ? url
    : webUrl(url);
const webOrCitationUrl = (url: string) =>
  /^#lumen-source-\d{1,3}$/.test(url) || namedSource(url) !== undefined
    ? url
    : webUrl(url);

const webOrTagUrl = (url: string) =>
  mentioned(url) !== undefined ? url : webUrl(url);

export default function MarkdownRenderer({
  text,
  streaming,
  onCitation,
  citation,
  names,
  record,
  changes,
  mentions,
  numbers,
  pressable,
  codeActions,
}: MarkdownProps) {
  const { t } = useI18n();
  const cites = Boolean(onCitation || citation || numbers);
  const citations = useMemo(
    () => ({
      onCitation,
      citation,
      streaming,
      mentions,
      numbers,
      pressable,
      codeActions,
    }),
    [onCitation, citation, streaming, mentions, numbers, pressable, codeActions]
  );
  const tagging = useMemo(
    () =>
      mentions &&
      ([
        ...TEXT_PLUGINS,
        [markdownMentions, { words: mentions.map(({ words }) => words) }],
      ] as typeof TEXT_PLUGINS),
    [mentions]
  );
  const { other, side, whole } = changes ?? {};
  const comparing = useMemo(
    () =>
      other === undefined
        ? undefined
        : ([
            ...COMPARED_PLUGINS,
            [markdownChanges, { other, side, whole }],
            markdownBreaks,
          ] as typeof RECORD_PLUGINS),
    [other, side, whole]
  );
  const naming = useMemo(
    () =>
      numbers
        ? ([
            ...TEXT_PLUGINS,
            [markdownCitations, { numbers }],
          ] as typeof CITATION_PLUGINS)
        : names?.length
          ? ([
              ...CITATION_PLUGINS,
              [markdownNames, { names }],
            ] as typeof CITATION_PLUGINS)
          : CITATION_PLUGINS,
    [names, numbers]
  );
  const translations = useMemo(
    () => ({ close: t('app.close'), copied: t('markdown.copied') }),
    [t]
  );

  return (
    <Citations value={citations}>
      <Streamdown
        className={`lumen-markdown min-w-0 break-words text-sm ${record ? 'lumen-record-text' : ''}`}
        mode={streaming ? 'streaming' : 'static'}
        isAnimating={streaming}
        components={comparing ? changeComponents : markdownComponents}
        remarkPlugins={
          comparing ??
          (cites ? naming : record ? RECORD_PLUGINS : (tagging ?? TEXT_PLUGINS))
        }
        plugins={BASE_PLUGINS}
        controls={false}
        skipHtml
        linkSafety={LINK_SAFETY}
        urlTransform={
          cites
            ? webOrCitationUrl
            : record
              ? webOrDayUrl
              : tagging
                ? webOrTagUrl
                : webUrl
        }
        translations={translations}
      >
        {text}
      </Streamdown>
    </Citations>
  );
}
