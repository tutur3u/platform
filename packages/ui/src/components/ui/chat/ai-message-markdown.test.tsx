import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { render, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AssistantMarkdown } from './ai-message-markdown';
import { normalizeAssistantMarkdown } from './ai-message-math';

const stylesheet = vi.hoisted(() => ({ loaded: false }));

vi.mock('katex/dist/katex.min.css', () => {
  stylesheet.loaded = true;
  return {};
});

const katexCssPath = createRequire(__filename).resolve(
  'katex/dist/katex.min.css'
);

const quadraticReply = [
  'Phương trình bậc hai có dạng \\(ax^2 + bx + c = 0\\) \\((a \\neq 0)\\).',
  '',
  '1. **Biệt thức:**',
  '',
  '\\[',
  '\\Delta = b^2 - 4ac',
  '\\]',
  '',
  '2.',
  '**Các trường hợp:**',
  '',
  '$$x_{1,2} = \\frac{-b \\pm \\sqrt{\\Delta}}{2a}$$',
].join('\n');

/** Text a reader sees: KaTeX's MathML copy is hidden by katex.min.css. */
function visibleText(root: HTMLElement) {
  const clone = root.cloneNode(true) as HTMLElement;
  for (const hidden of clone.querySelectorAll('.katex-mathml')) {
    hidden.remove();
  }
  return clone.textContent ?? '';
}

async function renderReply(text: string) {
  const view = render(<AssistantMarkdown text={text} />);
  await waitFor(() =>
    expect(view.container.querySelectorAll('.katex').length).toBeGreaterThan(0)
  );
  return view.container;
}

describe('AssistantMarkdown math', () => {
  it('loads the KaTeX stylesheet that hides the MathML copy', () => {
    expect(stylesheet.loaded).toBe(true);
    const css = readFileSync(katexCssPath, 'utf8');
    expect(css).toMatch(
      /\.katex \.katex-mathml\{[^}]*clip-path:inset\(50%\)[^}]*position:absolute/
    );
  });

  it('typesets each formula once with no raw delimiters left', async () => {
    const container = await renderReply(quadraticReply);
    const text = visibleText(container);

    expect(container.querySelectorAll('.katex').length).toBe(4);
    expect(container.querySelectorAll('.katex-display').length).toBe(2);
    expect(text).not.toMatch(/\\[()[\]]|\$/);
    // The plain copy of each formula lives only in the hidden MathML layer.
    for (const mathml of container.querySelectorAll('.katex-mathml')) {
      expect(mathml.closest('.katex')?.querySelector('.katex-html')).not.toBe(
        null
      );
    }
    expect(text.match(/Δ/g)?.length).toBe(2);
  });

  it('keeps an ordered item on the marker line', async () => {
    const container = await renderReply(quadraticReply);
    const items = Array.from(container.querySelectorAll('ol li'));

    expect(items.map((item) => item.textContent?.trim())).toEqual([
      'Biệt thức:',
      'Các trường hợp:',
    ]);
  });

  it('inherits the surrounding theme colour and scrolls wide display math', async () => {
    const container = await renderReply(quadraticReply);
    const wrapper = container.querySelector('[data-assistant-markdown]');
    const classes = wrapper?.className.split(/\s+/) ?? [];

    expect(classes).toEqual(
      expect.arrayContaining([
        '[&_.katex]:text-inherit',
        '[&_.katex_svg]:fill-current',
        '[&_.katex_svg]:stroke-current',
        '[&_.katex-display]:overflow-x-auto',
        '[&_.katex-display]:max-w-full',
      ])
    );
    // No inline colour is baked into the typeset output.
    for (const node of container.querySelectorAll('.katex, .katex *')) {
      expect(node.getAttribute('style') ?? '').not.toMatch(/(^|;)\s*color\s*:/);
      expect(node.getAttribute('fill') ?? '').not.toMatch(/^#|rgb|black/i);
    }
    const css = readFileSync(katexCssPath, 'utf8');
    expect(css).toMatch(/\.katex svg\{[^}]*fill:currentColor/);
    expect(css).toMatch(/\.katex svg\{[^}]*stroke:currentColor/);
  });
});

describe('normalizeAssistantMarkdown', () => {
  it('rewrites LaTeX delimiters outside code', () => {
    expect(normalizeAssistantMarkdown('so \\(x^2\\) and \\[y^2\\] here')).toBe(
      'so $$x^2$$ and $$y^2$$ here'
    );
    expect(normalizeAssistantMarkdown('  $$x = 1$$  \ntext $$y$$')).toBe(
      '  $$\n  x = 1\n  $$\ntext $$y$$'
    );
    expect(normalizeAssistantMarkdown('$$a$$ and $$b$$')).toBe(
      '$$a$$ and $$b$$'
    );
    expect(normalizeAssistantMarkdown('\\[\n  \\Delta\n\\]\nnext')).toBe(
      '$$\n\\Delta\n$$\nnext'
    );
    expect(
      normalizeAssistantMarkdown('`\\(a\\)`\n```\n\\[b\\]\n```\n\\(c\\)')
    ).toBe('`\\(a\\)`\n```\n\\[b\\]\n```\n$$c$$');
  });

  it('keeps inline math from pairing with a currency dollar', async () => {
    const source = 'Price is $5 and \\(x\\) grows';
    expect(normalizeAssistantMarkdown(source)).toBe(
      'Price is $5 and $$x$$ grows'
    );
    const container = await renderReply(source);
    expect(container.querySelectorAll('.katex').length).toBe(1);
    expect(visibleText(container)).toContain('Price is $5 and');
    expect(container.querySelector('.katex-mathml')?.textContent).toContain(
      'x'
    );
  });

  it('leaves escaped markdown brackets as text', () => {
    for (const source of [
      'read arr\\[0\\] first',
      'as shown \\[1\\].',
      'see \\[note\\] here',
    ]) {
      expect(normalizeAssistantMarkdown(source)).toBe(source);
    }
    expect(normalizeAssistantMarkdown('so \\[a_1\\] and \\[x = 1\\]')).toBe(
      'so $$a_1$$ and $$x = 1$$'
    );
    expect(normalizeAssistantMarkdown('\\[\nab\n\\]')).toBe('$$\nab\n$$');
  });

  it('keeps blockquote markers out of display math', () => {
    expect(
      normalizeAssistantMarkdown('> Note:\n> \\[\n> x^2\n> \\]\n> end')
    ).toBe('> Note:\n> $$\n> x^2\n> $$\n> end');
    expect(normalizeAssistantMarkdown('> $$x^2$$')).toBe('> $$\n> x^2\n> $$');
  });

  it('protects multi-backtick code spans', () => {
    for (const source of [
      '``a \\(x\\) ` b``',
      'use ```\\[x^2\\]``` inline',
      '`` `\\(y\\)` ``',
    ]) {
      expect(normalizeAssistantMarkdown(source)).toBe(source);
    }
    expect(normalizeAssistantMarkdown('``k`` then \\(z\\)')).toBe(
      '``k`` then $$z$$'
    );
  });

  it('leaves escaped delimiters and LaTeX row spacing alone', () => {
    expect(normalizeAssistantMarkdown('so $$a \\\\[2pt] b$$')).toBe(
      'so $$a \\\\[2pt] b$$'
    );
    expect(normalizeAssistantMarkdown('\\\\(not math\\\\)')).toBe(
      '\\\\(not math\\\\)'
    );
  });

  it('joins a bare ordered marker with its item text', () => {
    expect(normalizeAssistantMarkdown('1. a\n2.\n**b:**\n3. c')).toBe(
      '1. a\n2. **b:**\n3. c'
    );
    expect(normalizeAssistantMarkdown('2.\n3. next')).toBe('2.\n3. next');
  });
});
