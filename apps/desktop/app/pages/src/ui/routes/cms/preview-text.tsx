import type { ReactNode } from 'react';
import { type Components, defaultRemarkPlugins, Streamdown } from 'streamdown';
import { useI18n } from '../../i18n';
import { withoutHtml } from './without-html';

const PLUGINS = [...Object.values(defaultRemarkPlugins), withoutHtml];
const NO_CHECK = { enabled: false };

function Address({ href, children }: { href?: string; children?: ReactNode }) {
  // The address can be read, but a preview opens nothing.
  return (
    <span
      data-address=""
      title={href}
      className="break-words text-info underline"
    >
      {children}
    </span>
  );
}
function Picture({ alt }: { alt?: string }) {
  const { t } = useI18n();
  return (
    <span className="text-muted-foreground">
      [{t('cms.picture')}
      {alt ? `: ${alt}` : ''}]
    </span>
  );
}
const COMPONENTS: Components = {
  a: ({ href, children }) => <Address href={href}>{children}</Address>,
  img: ({ alt }) => <Picture alt={typeof alt === 'string' ? alt : undefined} />,
  // Code is shown as it is written. A diagram or a formula isn't drawn either.
  pre: ({ children }) => (
    <pre className="overflow-x-auto rounded-lg border bg-muted p-3 text-sm">
      {children}
    </pre>
  ),
  code: ({ children }) => <code className="font-mono text-sm">{children}</code>,
};
/** Only addresses of the web are shown. Anything else leaves its words behind. */
const webAddress = (url: string) =>
  /^https?:\/\//i.test(url) ? url : undefined;

/**
 * Somebody's Markdown as headings, lists and words. It is data: tags of HTML
 * are left out, no script runs, no address is opened and no picture is loaded.
 */
export function PreviewText({ text }: { text: string }) {
  return (
    <Streamdown
      mode="static"
      className="lumen-markdown min-w-0 break-words"
      components={COMPONENTS}
      remarkPlugins={PLUGINS}
      controls={false}
      linkSafety={NO_CHECK}
      urlTransform={webAddress}
    >
      {text}
    </Streamdown>
  );
}
