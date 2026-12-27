import { createContext, type ReactNode, useContext } from 'react';
import { type Components, defaultRemarkPlugins, Streamdown } from 'streamdown';
import { withoutHtml } from '../../routes/cms/without-html';
import { linkedSettingsPage } from './list';
import { leaveFor } from './mac-api';
import type { NewsTextProps } from './news-text';
import { Screenshot } from './screenshot';

const Shown = createContext<NewsTextProps['change']>({});

const LINK =
  'font-medium text-info underline decoration-from-font underline-offset-4 hover:decoration-2';

/** As in `isOutsideLink`: the window opens nothing else, so it is only words. */
function isWebsite(address: string) {
  if (!address.startsWith('https://') || !URL.canParse(address)) return false;
  const { username, password } = new URL(address);
  return !username && !password;
}

/** A page of Settings opens here, "Apps" behind it, and a website in the browser. */
function NewsLink({ href, children }: { href?: string; children?: ReactNode }) {
  if (href && linkedSettingsPage(href))
    return (
      <a className={LINK} href={`#${href}`}>
        {children}
      </a>
    );
  if (href === '/apps')
    return (
      <button
        type="button"
        className={`${LINK} cursor-pointer`}
        onClick={() => void leaveFor({ to: 'apps' })}
      >
        {children}
      </button>
    );
  if (!href || !isWebsite(href)) return <span>{children}</span>;
  // The app has no status bar, so this is where the address can be read.
  return (
    <a
      className={LINK}
      href={href}
      title={href}
      target="_blank"
      rel="noreferrer noopener"
    >
      {children}
    </a>
  );
}

/**
 * `/news/NAME.webp`, where NAME is the `picture` of the change. No pictures at
 * all leave its words, and an empty list says that it stands elsewhere.
 */
function NewsPicture({ src, alt = '' }: { src?: string; alt?: string }) {
  const { picture, pictures } = useContext(Shown);
  const isOwn = picture && src === `/news/${picture}.webp`;
  if (isOwn && pictures?.length === 0) return null;
  if (isOwn && pictures)
    return (
      <Screenshot
        pictures={pictures}
        alt={alt}
        className="h-auto max-w-full rounded-xl border bg-muted"
      />
    );
  return alt ? <span className="text-muted-foreground">{alt}</span> : null;
}

/** The headline stands above it, so all its headings are small, each close to its own part. */
const Heading = ({ children }: { children?: ReactNode }) => (
  <h5 className="mb-1.5 text-balance pt-3 font-semibold text-base text-foreground first:pt-0">
    {children}
  </h5>
);

const COMPONENTS: Components = {
  h1: ({ children }) => <Heading>{children}</Heading>,
  h2: ({ children }) => <Heading>{children}</Heading>,
  h3: ({ children }) => <Heading>{children}</Heading>,
  h4: ({ children }) => <Heading>{children}</Heading>,
  h5: ({ children }) => <Heading>{children}</Heading>,
  h6: ({ children }) => <Heading>{children}</Heading>,
  p: ({ children }) => <p>{children}</p>,
  strong: ({ children }) => (
    <strong className="font-semibold text-foreground">{children}</strong>
  ),
  ul: ({ children }) => (
    <ul className="list-disc space-y-1 ps-5 marker:text-muted-foreground">
      {children}
    </ul>
  ),
  ol: ({ children, start }) => (
    <ol
      className="list-decimal space-y-1 ps-5 marker:text-muted-foreground"
      start={start}
    >
      {children}
    </ol>
  ),
  li: ({ children }) => <li>{children}</li>,
  a: ({ href, children }) => <NewsLink href={href}>{children}</NewsLink>,
  img: ({ src, alt }) => (
    <NewsPicture src={typeof src === 'string' ? src : undefined} alt={alt} />
  ),
  inlineCode: ({ children }) => (
    <code className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-[0.875em] text-foreground">
      {children}
    </code>
  ),
  code: ({ children }) => (
    <pre className="overflow-x-auto rounded-xl border bg-muted p-4 font-mono text-sm text-foreground">
      <code>{children}</code>
    </pre>
  ),
};

const PLUGINS = [...Object.values(defaultRemarkPlugins), withoutHtml];
const LINK_SAFETY = { enabled: false };

/** Tags of HTML are left out, so the text only makes what stands above. */
export default function NewsMarkdown({ text, change }: NewsTextProps) {
  return (
    <Shown value={change}>
      <Streamdown
        className="lumen-markdown min-w-0 space-y-3"
        mode="static"
        components={COMPONENTS}
        controls={false}
        linkSafety={LINK_SAFETY}
        remarkPlugins={PLUGINS}
      >
        {text}
      </Streamdown>
    </Shown>
  );
}
