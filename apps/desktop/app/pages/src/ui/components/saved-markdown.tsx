import { memo } from 'react';
import { type Components, defaultRemarkPlugins, Streamdown } from 'streamdown';
import { markdownBreaks } from './markdown-breaks';

interface Part {
  type: string;
  value?: string;
  children?: Part[];
}

// Preserve literal tags, including examples pasted into questions. Convert them
// before the HTML stage, so even an HTML block is only a React text node.
function literalTags() {
  function visit(part: Part) {
    if (part.type === 'html') part.type = 'text';
    part.children?.forEach(visit);
  }
  return visit;
}

const plugins = [
  ...Object.values(defaultRemarkPlugins),
  literalTags,
  markdownBreaks,
];
const components: Components = {
  a: ({ children, href }) => (
    <span className="select-text">
      {children}
      {href && children !== href && (
        <span className="text-muted-foreground"> ({href})</span>
      )}
    </span>
  ),
  img: ({ alt }) => <span className="text-muted-foreground">{alt}</span>,
  inlineCode: ({ children }) => (
    <code className="rounded bg-muted px-1 font-mono text-[0.9em]">
      {children}
    </code>
  ),
  code: ({ children }) => (
    <pre className="max-w-full overflow-x-auto rounded-md bg-muted p-3 text-foreground">
      <code>{children}</code>
    </pre>
  ),
  table: ({ children }) => (
    <div className="max-w-full overflow-x-auto">
      <table className="w-full text-start">{children}</table>
    </div>
  ),
};

const webAddress = (url: string) =>
  /^https?:\/\//i.test(url) ? url : undefined;

/** Display only. No navigation, previews, record lookups or diagram execution. */
export const SavedMarkdown = memo(function SavedMarkdown({
  text,
}: {
  text: string;
}) {
  return (
    <Streamdown
      className="lumen-markdown min-w-0 max-w-full space-y-2 wrap-anywhere"
      mode="static"
      components={components}
      remarkPlugins={plugins}
      controls={false}
      skipHtml
      urlTransform={webAddress}
    >
      {text}
    </Streamdown>
  );
});
