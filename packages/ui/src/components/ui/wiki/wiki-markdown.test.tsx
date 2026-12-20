import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { WikiMarkdown, wikiPageHrefFactory } from './wiki-markdown';
import { isUnsafeNetworkPathUrl } from './wiki-markdown-view';

vi.mock('next-intl', () => ({
  useTranslations: (namespace: string) => (key: string) =>
    `${namespace}.${key}`,
}));

const base = '/en/ws-1/wiki';

function renderPage(markdown: string) {
  return render(
    <WikiMarkdown
      hrefForPage={wikiPageHrefFactory(base, 'handbook')}
      internalPrefixes={[base]}
      markdown={markdown}
      spaceSlug="handbook"
    />
  ).container;
}

describe('WikiMarkdown', () => {
  it('drops picture sources, srcset and id clobbering from author HTML', () => {
    const html = renderPage(
      [
        '<picture><source srcset="http://tracker.example/p.png"><img src="https://example.com/a.png"></picture>',
        '',
        '<div id="wiki-heading-setup">x</div>',
        '',
        '## Setup',
      ].join('\n')
    ).innerHTML;
    expect(html).not.toContain('tracker.example');
    expect(html).not.toMatch(/srcset/i);
    expect(html).not.toContain('<source');
    expect(html).toContain('id="user-content-wiki-heading-setup"');
    expect(html).toContain('id="wiki-heading-setup"');
  });

  it('opens only external links in a new tab without a referrer', () => {
    const view = renderPage(
      '[out](https://example.com) and [in](/en/ws-1/wiki/handbook/a) and [top](#wiki-heading-x)'
    );
    const [outside, inside, top] = Array.from(view.querySelectorAll('a'));
    expect(outside?.getAttribute('rel')).toBe(
      'noopener noreferrer nofollow ugc'
    );
    expect(outside?.getAttribute('target')).toBe('_blank');
    expect(inside?.getAttribute('target')).toBeNull();
    expect(top?.getAttribute('target')).toBeNull();
    expect(top?.getAttribute('href')).toBe('#wiki-heading-x');
  });

  it('strips script tags, event handlers and raw iframes', () => {
    const html = renderPage(
      [
        '<script>window.pwned = 1</script>',
        '',
        '<img src="https://example.com/x.png" onerror="window.pwned = 2">',
        '',
        '<iframe src="https://evil.example"></iframe>',
        '',
        '<a href="https://example.com" onclick="alert(1)">x</a>',
      ].join('\n')
    ).innerHTML;
    expect(html).not.toContain('<script');
    expect(html).not.toMatch(/onerror|onclick/i);
    expect(html).not.toContain('evil.example');
    expect((window as { pwned?: number }).pwned).toBeUndefined();
  });

  it('renders unsafe link and image targets as plain text', () => {
    const container = renderPage(
      [
        '[click](javascript:alert(1))',
        '',
        '[data](data:text/html;base64,PHNjcmlwdD4=)',
        '',
        '[proto](//evil.example/x)',
        '',
        '![pic](javascript:alert(1))',
        '',
        '[creds](https://user:secret@example.com/)',
      ].join('\n')
    );
    for (const anchor of container.querySelectorAll('a'))
      expect(anchor.getAttribute('href') ?? '').not.toMatch(
        /javascript:|data:|^\/\//i
      );
    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toContain('click');
    expect(container.textContent).toContain('pic');
    expect(container.innerHTML).not.toContain('secret@');
    expect(container.textContent).toContain('creds');
  });

  it('gives headings the ids the table of contents links to', () => {
    const container = renderPage('## Getting started\n\n### Getting started');
    expect(container.querySelector('#wiki-heading-getting-started')).not.toBe(
      null
    );
    expect(
      container.querySelector('#wiki-heading-getting-started-1')
    ).not.toBeNull();
  });

  it('renders compact snippets without heading anchors and admits asset images', () => {
    const assets = '/api/v1/workspaces/ws-1/wiki/spaces/handbook/assets';
    const { container } = render(
      <WikiMarkdown
        hrefForPage={wikiPageHrefFactory(base, 'handbook')}
        internalPrefixes={[base, `${assets}/`]}
        markdown={`## Getting started\n\n![shot](${assets}/${'a'.repeat(64)}) ![x](/api/v1/other.png)`}
        spaceSlug="handbook"
        variant="compact"
      />
    );
    expect(container.querySelector('[id^="wiki-heading-"]')).toBeNull();
    const images = Array.from(container.querySelectorAll('img'));
    expect(images.map((img) => img.getAttribute('src'))).toEqual([
      `${assets}/${'a'.repeat(64)}`,
    ]);
  });

  it('renders GitHub alert blockquotes as callouts', () => {
    const container = renderPage('> [!WARNING]\n> Rotate the key first.');
    const callout = container.querySelector('[data-callout="warning"]');
    expect(callout).not.toBeNull();
    expect(callout?.textContent).toContain('wiki.callout.warning');
    expect(callout?.textContent).toContain('Rotate the key first.');
    expect(callout?.textContent).not.toContain('[!WARNING]');
  });

  it('rewrites wikilinks to internal hrefs', () => {
    const container = renderPage(
      'See [[guides/setup#first-run|Setup]] and [[ops:Run of show]].'
    );
    const hrefs = [...container.querySelectorAll('a')].map((a) =>
      a.getAttribute('href')
    );
    expect(hrefs).toContain(
      '/en/ws-1/wiki/handbook/guides/setup#wiki-heading-first-run'
    );
    expect(hrefs).toContain('/en/ws-1/wiki/ops/run-of-show');
  });

  it('turns a bare YouTube link into a sandboxed privacy embed', () => {
    const iframe = renderPage(
      'Intro\n\nhttps://www.youtube.com/watch?v=dQw4w9WgXcQ\n'
    ).querySelector('iframe');
    expect(iframe?.getAttribute('src')).toBe(
      'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ'
    );
    expect(iframe?.getAttribute('sandbox')).toContain('allow-scripts');
    expect(iframe?.getAttribute('loading')).toBe('lazy');
  });

  it('drops a blank table header row but keeps a real one', () => {
    const blank = renderPage('| | |\n|---|---|\n| Date | Saturday |');
    expect(blank.querySelector('thead')).toBeNull();
    expect(blank.querySelector('tr')?.textContent).toContain('Date');
    const real = renderPage('| Key | Value |\n|---|---|\n| Date | Saturday |');
    expect(real.querySelector('thead')?.textContent).toContain('Key');
  });
});

describe('WikiMarkdown math', () => {
  it('renders inline math within Vietnamese and Unicode prose', () => {
    const container = renderPage(
      String.raw`Diện tích hình tròn: $$A = \pi r^2$$, với bán kính r ≥ 0.`
    );
    const paragraph = container.querySelector('p');

    expect(paragraph?.textContent).toContain('Diện tích hình tròn:');
    expect(paragraph?.textContent).toContain(', với bán kính r ≥ 0.');
    expect(paragraph?.querySelectorAll('.katex')).toHaveLength(1);
    expect(paragraph?.querySelector('.katex-display')).toBeNull();
    expect(paragraph?.querySelector('math annotation')?.textContent).toBe(
      String.raw`A = \pi r^2`
    );
  });

  it('renders a multiline display expression between paragraphs', () => {
    const container = renderPage(
      [
        'Before the equation.',
        '',
        '$$',
        String.raw`\frac{1}{2}`,
        '+ 1',
        '$$',
        '',
        'After the equation.',
      ].join('\n')
    );

    expect(container.querySelectorAll('.katex-display')).toHaveLength(1);
    expect(container.querySelector('.katex-display math mfrac')).not.toBeNull();
    expect(
      Array.from(container.querySelectorAll('p'), (p) => p.textContent)
    ).toEqual(['Before the equation.', 'After the equation.']);
  });

  it('keeps currency and single-dollar expressions literal', () => {
    const markdown = 'Compare $100 and $200. The source mentions $x^2$.';
    const container = renderPage(markdown);

    expect(container.querySelector('p')?.textContent).toBe(markdown);
    expect(container.querySelector('.katex')).toBeNull();
  });

  it('keeps TeX-like strings in inline and fenced code literal', () => {
    const container = renderPage(
      ['Print `$x$ $$y$$`.', '', '```text', '$100 and $$z$$', '```'].join('\n')
    );

    expect(container.querySelector('p code')?.textContent).toBe('$x$ $$y$$');
    expect(container.querySelector('pre')?.textContent?.trim()).toBe(
      '$100 and $$z$$'
    );
    expect(container.querySelector('.katex')).toBeNull();
  });

  it('preserves malformed LaTeX and renders the surrounding content', () => {
    const container = renderPage(
      String.raw`Before $$\frac{1{$$ and after, with valid math $$x^2$$.`
    );

    expect(container.querySelector('p')?.textContent).toContain(
      String.raw`\frac{1{`
    );
    expect(container.querySelector('p')?.textContent).toContain('and after');
    expect(
      Array.from(
        container.querySelectorAll('math annotation'),
        (annotation) => annotation.textContent
      )
    ).toContain('x^2');
  });

  it('keeps an unclosed inline delimiter visible', () => {
    const markdown = 'Unfinished formula $$x + 1';
    const container = renderPage(markdown);

    expect(container.querySelector('p')?.textContent).toBe(markdown);
    expect(container.querySelector('.katex')).toBeNull();
  });

  it('does not turn an untrusted TeX href into a link', () => {
    const container = renderPage(
      String.raw`Inspect $$\href{javascript:void(0)}{unsafe}$$.`
    );

    expect(container.querySelector('p')?.textContent).toContain('href');
    expect(container.querySelector('a, [href], [xlink\\:href]')).toBeNull();
  });

  it('keeps hostile HTML in a display block inside the math output', () => {
    const container = renderPage(
      [
        '$$',
        String.raw`\text{<img src="https://example.com/math.png" onerror="void(0)"><script>void(0)</script>}`,
        '$$',
      ].join('\n')
    );

    expect(container.querySelector('.katex-display')).not.toBeNull();
    expect(container.querySelector('math annotation')?.textContent).toContain(
      '<img'
    );
    expect(container.querySelector('img, script, [onerror]')).toBeNull();
  });
});

describe('WikiMarkdown router-aware internal links', () => {
  it('routes internal page links through linkComponent while keeping external, hash, and asset links as plain anchors', () => {
    const navigated = vi.fn();
    const onInternalClick = vi.fn();

    function FakeRouterLink({
      href,
      onClick,
      children,
      ...props
    }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
      return (
        <a
          {...props}
          data-router-link="true"
          href={href}
          onClick={(event) => {
            onClick?.(event);
            if (
              !event.defaultPrevented &&
              event.button === 0 &&
              !event.metaKey &&
              !event.ctrlKey &&
              !event.shiftKey &&
              !event.altKey
            ) {
              event.preventDefault();
              navigated(href);
            }
          }}
        >
          {children}
        </a>
      );
    }

    const assets = `/api/v1/workspaces/ws-1/wiki/spaces/handbook/assets`;
    const assetHref = `${assets}/${'b'.repeat(64)}`;
    const { container } = render(
      <WikiMarkdown
        hrefForPage={wikiPageHrefFactory(base, 'handbook')}
        internalPrefixes={[`${base}/`, `${assets}/`]}
        linkComponent={FakeRouterLink}
        markdown={[
          'See [[guides/setup|Setup guide]] and [External](https://example.com)',
          '',
          'Jump to [Section](#wiki-heading-setup) or [Asset](' +
            assetHref +
            ')',
        ].join('\n')}
        onInternalLinkClick={onInternalClick}
        spaceSlug="handbook"
      />
    );

    const anchors = Array.from(container.querySelectorAll('a'));
    const internal = anchors.find((a) => a.textContent === 'Setup guide')!;
    const external = anchors.find((a) => a.textContent === 'External')!;
    const hash = anchors.find((a) => a.textContent === 'Section')!;
    const asset = anchors.find((a) => a.textContent === 'Asset')!;

    expect(internal.getAttribute('data-router-link')).toBe('true');
    expect(internal.getAttribute('href')).toBe(`${base}/handbook/guides/setup`);
    expect(external.getAttribute('data-router-link')).toBeNull();
    expect(external.getAttribute('target')).toBe('_blank');
    expect(hash.getAttribute('data-router-link')).toBeNull();
    expect(asset.getAttribute('data-router-link')).toBeNull();

    // Plain click invokes router & onInternalLinkClick
    internal.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 })
    );
    expect(navigated).toHaveBeenCalledWith(`${base}/handbook/guides/setup`);
    expect(onInternalClick).toHaveBeenCalledTimes(1);

    // Modified clicks preserve native new-tab behavior
    navigated.mockClear();
    onInternalClick.mockClear();
    internal.dispatchEvent(
      new MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        button: 0,
        metaKey: true,
      })
    );
    internal.dispatchEvent(
      new MouseEvent('click', {
        bubbles: true,
        cancelable: true,
        button: 0,
        ctrlKey: true,
      })
    );
    internal.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true, button: 1 })
    );
    expect(navigated).not.toHaveBeenCalled();
    expect(onInternalClick).not.toHaveBeenCalled();
  });

  it('keeps plain <a> anchors when linkComponent is omitted (public /wiki/s and /wiki/p routes)', () => {
    const view = renderPage('See [[guides/setup|Setup guide]]');
    const link = view.querySelector('a')!;
    expect(link.getAttribute('data-router-link')).toBeNull();
    expect(link.getAttribute('href')).toBe(`${base}/handbook/guides/setup`);
  });

  it('preserves explicit target="_blank" on internal HTML links with native anchor and safe rel', () => {
    const customLink = vi.fn(
      ({ href, children, ...props }: React.ComponentProps<'a'>) => (
        <a data-router-link="true" href={href} {...props}>
          {children}
        </a>
      )
    );
    const onInternal = vi.fn();
    const { container } = render(
      <WikiMarkdown
        hrefForPage={wikiPageHrefFactory(base, 'handbook')}
        internalPrefixes={[`${base}/`]}
        linkComponent={customLink}
        markdown={[
          `<a href="${base}/handbook/beta" target="_blank">New tab</a>`,
          '',
          `<a href="${base}/handbook/gamma" target="evil-frame">Arbitrary target</a>`,
        ].join('\n')}
        onInternalLinkClick={onInternal}
        spaceSlug="handbook"
      />
    );
    const links = Array.from(container.querySelectorAll('a'));
    const blankLink = links.find((el) => el.textContent === 'New tab')!;
    const arbitraryLink = links.find(
      (el) => el.textContent === 'Arbitrary target'
    )!;

    expect(blankLink.getAttribute('target')).toBe('_blank');
    expect(blankLink.getAttribute('rel')).toBe('noopener noreferrer');
    expect(blankLink.getAttribute('data-router-link')).toBeNull();

    // Arbitrary named targets are stripped by sanitization and routed normally.
    expect(arbitraryLink.getAttribute('target')).toBeNull();
    expect(arbitraryLink.getAttribute('data-router-link')).toBe('true');
  });

  it('renders protocol-relative network paths as plain text even when the path matches an internal prefix', () => {
    const { container } = render(
      <WikiMarkdown
        hrefForPage={wikiPageHrefFactory('/wiki/ws-1', 'handbook')}
        internalPrefixes={['/wiki/ws-1/', '/ws-1/wiki/']}
        markdown="[Network](//host/ws-1/wiki/beta)"
        spaceSlug="handbook"
      />
    );
    expect(container.querySelectorAll('a')).toHaveLength(0);
    expect(container.textContent).toContain('Network');
  });

  it('strips TAB/CR/LF controls, entities, percent-encodings, and backslash network paths on href and src', () => {
    const unsafeStarts = [
      '//',
      '/\t/',
      '/\n/',
      '/\r/',
      '/&#9;/',
      '/&#x9;/',
      '/%09/',
      '/%0a/',
      '/%0d/',
      '/%2F/',
      '/%5C/',
      '/\\/',
      '/\\',
      '\\/',
      '\\\\',
      '/\t\\',
      '\\\t/',
    ];
    for (const start of unsafeStarts) {
      const target = `${start}host.invalid/ws-1/wiki/beta`;
      expect(isUnsafeNetworkPathUrl(target), target).toBe(true);
    }

    const httpsUrl = 'HTTPS://host.invalid/ws-1/wiki/beta';
    expect(isUnsafeNetworkPathUrl(httpsUrl)).toBe(false);
    expect(isUnsafeNetworkPathUrl('/ws-1/wiki/beta')).toBe(false);
    expect(isUnsafeNetworkPathUrl('/api/assets/page.png')).toBe(false);
    expect(isUnsafeNetworkPathUrl('#wiki-heading-setup')).toBe(false);

    const prefixes = ['/wiki/ws-1/', '/ws-1/wiki/', '/api/assets/'];
    const renderedStarts = [
      '/\t/',
      '/&#9;/',
      '/\n/',
      '/\r/',
      '/%09/',
      '/%2F/',
      '/%5C/',
      '/\\/',
      '/\\',
      '\\/',
      '\\\\',
    ];
    for (const start of renderedStarts) {
      const target = `${start}host.invalid/ws-1/wiki/beta`;
      const { container, unmount } = render(
        <WikiMarkdown
          hrefForPage={wikiPageHrefFactory('/wiki/ws-1', 'handbook')}
          internalPrefixes={prefixes}
          markdown={[
            `<a href="${target}">raw-link</a>`,
            '',
            `<img alt="raw-img" src="${target}">`,
            '',
            `[md-link](${target})`,
            '',
            `![md-img](${target})`,
          ].join('\n')}
          spaceSlug="handbook"
        />
      );
      expect(container.querySelectorAll('a'), target).toHaveLength(0);
      expect(container.querySelectorAll('img'), target).toHaveLength(0);
      unmount();
    }
  });

  it('preserves blockquote styling, page heading scroll margins, and compact limits', () => {
    const { container: pageContainer, unmount } = render(
      <WikiMarkdown
        hrefForPage={wikiPageHrefFactory('/wiki/ws-1', 'handbook')}
        internalPrefixes={['/wiki/ws-1/']}
        markdown={'# Heading\n\n> Quoted line'}
        spaceSlug="handbook"
        variant="page"
      />
    );
    const pageRoot = pageContainer.querySelector('.wiki-markdown');
    expect(pageRoot?.className).toContain('text-foreground');
    expect(pageRoot?.className).toContain('scroll-mt-24');
    const quote = pageContainer.querySelector('blockquote');
    expect(quote?.className).toContain('border-l-4');
    expect(quote?.className).toContain('text-muted-foreground');
    unmount();

    const { container: compactContainer } = render(
      <WikiMarkdown
        hrefForPage={wikiPageHrefFactory('/wiki/ws-1', 'handbook')}
        internalPrefixes={['/wiki/ws-1/']}
        markdown={'# Comment heading\n\nBody'}
        spaceSlug="handbook"
        variant="compact"
      />
    );
    const compactRoot = compactContainer.querySelector('.wiki-markdown');
    expect(compactRoot?.className).toContain('[&_img]:max-h-80');
    expect(compactRoot?.className).toContain(
      '[&_:is(h1,h2,h3,h4,h5,h6)]:text-sm'
    );
    expect(compactRoot?.className).toContain(
      '[&_:is(h1,h2,h3,h4,h5,h6)]:font-semibold'
    );
  });
});
