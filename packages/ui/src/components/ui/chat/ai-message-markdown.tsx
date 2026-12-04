'use client';

import { cjk } from '@streamdown/cjk';
import { code } from '@streamdown/code';
import { createMathPlugin } from '@streamdown/math';
import { mermaid as mermaidPlugin } from '@streamdown/mermaid';
// KaTeX output carries a hidden MathML copy and SVG radicals sized by this
// stylesheet; without it every formula shows twice and roots stretch.
import 'katex/dist/katex.min.css';
import {
  Component,
  type ComponentProps,
  type ErrorInfo,
  type ReactNode,
} from 'react';
import { defaultRemarkPlugins, Streamdown } from 'streamdown';
import { normalizeAssistantMarkdown } from './ai-message-math';

const math = createMathPlugin({ singleDollarTextMath: true });
const markdownPlugins = {
  code,
  mermaid: mermaidPlugin,
  math,
  cjk,
};

class AiMarkdownErrorBoundary extends Component<
  { children: ReactNode; fallback: ReactNode },
  { hasError: boolean }
> {
  constructor(props: { children: ReactNode; fallback: ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    this.setState({ hasError: true });
  }

  render() {
    return this.state.hasError ? this.props.fallback : this.props.children;
  }
}

export function AssistantMarkdown({
  isAnimating,
  text,
  components,
  remarkPlugins,
}: {
  isAnimating?: boolean;
  text: string;
  components?: ComponentProps<typeof Streamdown>['components'];
  remarkPlugins?: ComponentProps<typeof Streamdown>['remarkPlugins'];
}) {
  return (
    <div
      data-assistant-markdown
      className="wrap-break-word [&_pre]:overflow-x-hidden! [&_pre]:whitespace-pre-wrap! [&_pre_code]:whitespace-pre-wrap! min-w-0 max-w-full overflow-hidden [&_.katex-display]:max-w-full [&_.katex-display]:overflow-x-auto [&_.katex-display]:overflow-y-hidden [&_.katex-display]:py-1 [&_.katex]:text-inherit [&_.katex_svg]:fill-current [&_.katex_svg]:stroke-current [&_a]:break-all [&_li>p:first-child]:inline [&_pre]:max-w-full"
    >
      <AiMarkdownErrorBoundary
        fallback={<p className="whitespace-pre-wrap">{text}</p>}
      >
        <Streamdown
          components={components}
          remarkPlugins={
            remarkPlugins
              ? [...Object.values(defaultRemarkPlugins), ...remarkPlugins]
              : undefined
          }
          caret="block"
          controls={{ code: !isAnimating, mermaid: !isAnimating }}
          isAnimating={isAnimating}
          linkSafety={{ enabled: false }}
          plugins={markdownPlugins}
        >
          {normalizeAssistantMarkdown(text)}
        </Streamdown>
      </AiMarkdownErrorBoundary>
    </div>
  );
}
