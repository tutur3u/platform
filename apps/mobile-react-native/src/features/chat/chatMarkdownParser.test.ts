import {
  buildCheckedChatLink,
  decodeChatCharacterReferences,
  formatCheckedLinkLabel,
  parseChatMarkdown,
} from './chatMarkdownParser';
import type { ChatMarkdownInline } from './threadTypes';

function collectText(nodes: readonly ChatMarkdownInline[]): string {
  return nodes
    .map((node) => {
      switch (node.type) {
        case 'text':
          return node.text;
        case 'code':
          return node.code;
        case 'link':
          return formatCheckedLinkLabel(node.link);
        case 'bold':
        case 'italic':
        case 'strike':
          return collectText(node.children);
      }
    })
    .join('');
}

describe('chatMarkdownParser', () => {
  it('never treats message text as HTML', () => {
    const raw =
      '<script>alert(1)</script> <b>bold</b> <a href="https://evil.example">click</a> <img src=x onerror=alert(1)>';
    const blocks = parseChatMarkdown(raw);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.type).toBe('paragraph');
    if (blocks[0]?.type === 'paragraph') {
      const flattened = collectText(blocks[0].children);
      expect(flattened).toContain('<script>alert(1)</script>');
      expect(flattened).toContain('<b>bold</b>');
      expect(flattened).toContain('<img src=x onerror=alert(1)>');
    }
  });

  it('keeps unclosed inline and block marks as literal plain text', () => {
    const cases = [
      '**unclosed bold',
      '*unclosed italic',
      '_unclosed underscore',
      '~~unclosed strike',
      '`unclosed code',
      '[unclosed link](https://docs.example/guide',
      '```ts\nconst x = 1;',
    ];

    for (const input of cases) {
      const blocks = parseChatMarkdown(input);
      expect(blocks.every((b) => b.type === 'paragraph')).toBe(true);
      const text = blocks
        .map((b) => (b.type === 'paragraph' ? collectText(b.children) : ''))
        .join('\n');
      expect(text).toContain(input.split('\n')[0] ?? '');
    }
  });

  it('parses nested unordered and ordered lists and caps excessive depth', () => {
    const md = [
      '- Top level',
      '  - Nested level 1',
      '    1. Ordered level 2',
      '              - Deeply indented item',
    ].join('\n');

    const blocks = parseChatMarkdown(md);
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.type).toBe('list');
    if (blocks[0]?.type === 'list') {
      expect(blocks[0].items.map((item) => item.depth)).toEqual([0, 1, 2, 4]);
      expect(blocks[0].items.map((item) => item.ordered)).toEqual([
        false,
        false,
        true,
        false,
      ]);
      expect(blocks[0].items[2]?.marker).toBe('1.');
    }
  });

  it('parses fenced code blocks literally without interpreting inner markdown or HTML', () => {
    const md = [
      'Before',
      '```ts',
      'const html = "<b>**not bold**</b>";',
      '```',
      'After',
    ].join('\n');

    const blocks = parseChatMarkdown(md);
    expect(blocks.map((b) => b.type)).toEqual([
      'paragraph',
      'codeBlock',
      'paragraph',
    ]);
    if (blocks[1]?.type === 'codeBlock') {
      expect(blocks[1].language).toBe('ts');
      expect(blocks[1].code).toBe('const html = "<b>**not bold**</b>";');
    }
  });

  it('keeps unsupported markdown constructs (tables and images) as plain text', () => {
    const md = [
      '| Col A | Col B |',
      '| --- | --- |',
      '| 1 | 2 |',
      '',
      '![Architecture diagram](https://media.example/arch.png)',
    ].join('\n');

    const blocks = parseChatMarkdown(md);
    expect(blocks).toHaveLength(2);
    expect(blocks[0]?.type).toBe('paragraph');
    expect(blocks[1]?.type).toBe('paragraph');
    if (blocks[1]?.type === 'paragraph') {
      expect(blocks[1].children).toEqual([
        { type: 'text', text: 'Architecture diagram' },
      ]);
    }
  });

  it('handles very long text safely in bounded linear time without dropping trailing content', () => {
    const repeatedMarks = '*_~`['.repeat(6000);
    const tailMarker = 'END_OF_LONG_MESSAGE';
    const input = `${repeatedMarks} ${tailMarker}`;

    const blocks = parseChatMarkdown(input);
    expect(blocks.length).toBeGreaterThan(0);
    const joined = blocks
      .map((b) => (b.type === 'paragraph' ? collectText(b.children) : ''))
      .join('\n');
    expect(joined).toContain(tailMarker);
  });

  it('decodes bridged external chat references up to 3 passes, keeps non-legacy semicolonless words literal, and renders literally with links', () => {
    expect(
      decodeChatCharacterReferences(
        'a &amp b &lt;c&gt; &copy2026 &#38 &foo &apostrophe &bullet &trademark &mdash &apos; &bull; &trade; &mdash;'
      )
    ).toBe(
      "a & b <c> \u00A92026 & &foo &apostrophe &bullet &trademark &mdash ' \u2022 \u2122 \u2014"
    );
    expect(decodeChatCharacterReferences('&amp;amp;amp;lt;')).toBe('&lt;');

    const blocks = parseChatMarkdown(
      '&#42;not bold&#42; # no heading    four spaces https://a.example/x.',
      { externalChat: true }
    );
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.type).toBe('paragraph');
    if (blocks[0]?.type === 'paragraph') {
      expect(blocks[0].children).toEqual([
        { type: 'text', text: '*not bold* # no heading    four spaces ' },
        {
          type: 'link',
          link: {
            href: 'https://a.example/x',
            scheme: 'https',
            host: 'a.example',
            displayHost: 'a.example',
            visibleText: 'https://a.example/x',
            mismatchedHost: false,
          },
        },
        { type: 'text', text: '.' },
      ]);
    }
  });

  it('accepts only checked http/https links, shows the host, and exposes the real host on spoofed labels', () => {
    expect(buildCheckedChatLink('javascript:alert(1)', 'Run')).toBeNull();
    expect(buildCheckedChatLink('file:///etc/passwd', 'File')).toBeNull();
    expect(
      buildCheckedChatLink('https://user:pass@evil.example/x', 'Login')
    ).toBeNull();

    const descriptive = buildCheckedChatLink(
      'https://docs.example/guide',
      'Release guide'
    );
    expect(descriptive).not.toBeNull();
    expect(descriptive?.mismatchedHost).toBe(false);
    expect(formatCheckedLinkLabel(descriptive!)).toBe(
      'Release guide (docs.example)'
    );

    const httpLink = buildCheckedChatLink('http://status.example/health');
    expect(httpLink?.scheme).toBe('http');
    expect(formatCheckedLinkLabel(httpLink!)).toBe(
      'http://status.example/health'
    );

    const spoofedUrlLabel = buildCheckedChatLink(
      'https://evil.example/steal',
      'https://bank.example/login'
    );
    expect(spoofedUrlLabel?.mismatchedHost).toBe(true);
    expect(formatCheckedLinkLabel(spoofedUrlLabel!)).toBe('evil.example');

    const spoofedBareHost = buildCheckedChatLink(
      'https://evil.example/phish',
      'Sign in at tuturuuu.com/account'
    );
    expect(spoofedBareHost?.mismatchedHost).toBe(true);
    expect(formatCheckedLinkLabel(spoofedBareHost!)).toBe('evil.example');

    // Emphasis-wrapped spoofed label containing real host in its path must still be replaced with the real host.
    const spoofedEmphasisPath = buildCheckedChatLink(
      'https://evil.example/phish',
      '**bank.example/evil.example**'
    );
    expect(spoofedEmphasisPath?.mismatchedHost).toBe(true);
    expect(formatCheckedLinkLabel(spoofedEmphasisPath!)).toBe('evil.example');

    // Bidi control characters or path-only host mentions cannot hide the real host.
    const spoofedBidi = buildCheckedChatLink(
      'https://evil.example/phish',
      '\u202Ebank.example'
    );
    expect(spoofedBidi?.mismatchedHost).toBe(true);
    expect(formatCheckedLinkLabel(spoofedBidi!)).toBe('evil.example');

    const pathOnlyHost = buildCheckedChatLink(
      'https://evil.example/phish',
      'visit /evil.example'
    );
    expect(pathOnlyHost?.mismatchedHost).toBe(false);
    expect(formatCheckedLinkLabel(pathOnlyHost!)).toBe(
      'visit /evil.example (evil.example)'
    );

    const sameHostLabel = buildCheckedChatLink(
      'https://docs.example/v2',
      'docs.example/v2'
    );
    expect(sameHostLabel?.mismatchedHost).toBe(false);
    expect(formatCheckedLinkLabel(sameHostLabel!)).toBe('docs.example/v2');

    // Disallowed scheme in markdown link stays plain text.
    const unsafeBlocks = parseChatMarkdown('[Click](javascript:alert(1))');
    if (unsafeBlocks[0]?.type === 'paragraph') {
      expect(unsafeBlocks[0].children).toEqual([
        { type: 'text', text: '[Click](javascript:alert(1))' },
      ]);
    }
  });
});
