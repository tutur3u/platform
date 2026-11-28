import { describe, expect, it } from 'vitest';
import {
  extractWikiHeadings,
  headingText,
  markdownToPlainText,
  safeWikiRenderHref,
  slugifyWikiSegment,
  wikiCodeFence,
} from './index.js';
import {
  parseAtxHeading,
  parseCodeFence,
  replaceInlineLinks,
  replaceWikiLinks,
  stripAtxClosingSequence,
  stripBlockMarker,
  stripHtmlTags,
  trimEndChar,
} from './scan.js';

const wiki = (value: string) =>
  replaceWikiLinks(value, (target, label) => `{${target}|${label ?? '-'}}`);

describe('linear Markdown scanners', () => {
  it('strips HTML tags like <[^>]+> and leaves no tag behind', () => {
    expect(stripHtmlTags('a<b>c</b>d', '')).toBe('acd');
    expect(stripHtmlTags('a<b>c', ' ')).toBe('a c');
    expect(stripHtmlTags('<>', '')).toBe('<>');
    expect(stripHtmlTags('a < b and c > d', '')).toBe('a  d');
    expect(stripHtmlTags('1 < 2', '')).toBe('1 < 2');
    expect(stripHtmlTags('x>y', '')).toBe('x>y');
    // Multi-character cases that defeat a single-pass sanitizer elsewhere.
    expect(stripHtmlTags('<scr<script>ipt>alert(1)</script>', '')).toBe(
      'ipt>alert(1)'
    );
    expect(stripHtmlTags('<<script>script>x', '')).toBe('script>x');
    expect(stripHtmlTags('<<a>b>', '')).toBe('b>');
    expect(stripHtmlTags('<><b>', '')).toBe('<>');
    expect(stripHtmlTags('<img src=x onerror=alert(1)//', '')).toBe(
      '<img src=x onerror=alert(1)//'
    );
    for (const input of [
      '<<<<a>>>>',
      '<scr<script>ipt>',
      '<</a>a>',
      '<!-<!--->->',
      '<a<b<c>>>',
    ]) {
      const once = stripHtmlTags(input, '');
      expect(stripHtmlTags(once, '')).toBe(once);
      expect(once).not.toMatch(/<[^<>]+>/);
    }
  });

  it('replaces images and links with their text', () => {
    expect(replaceInlineLinks('a ![alt](x.png) b', true)).toBe('a alt b');
    expect(replaceInlineLinks('[x](u) [y](v)', false)).toBe('x y');
    expect(replaceInlineLinks('[[x](u)', false)).toBe('[x');
    expect(replaceInlineLinks('[a] (u)', false)).toBe('[a] (u)');
    expect(replaceInlineLinks('[a](u', false)).toBe('[a](u');
    expect(replaceInlineLinks('[a]b [c](d)', false)).toBe('[a]b c');
    expect(replaceInlineLinks('[](u)', false)).toBe('');
    expect(replaceInlineLinks('![a](b(c))', true)).toBe('a)');
    expect(replaceInlineLinks('!![a](b)', true)).toBe('!a');
  });

  it('replaces wikilinks with label or target', () => {
    expect(wiki('see [[Page]] now')).toBe('see {Page|-} now');
    expect(wiki('[[Page|Label]]')).toBe('{Page|Label}');
    expect(wiki('[[Page#Part|Label]]')).toBe('{Page|Label}');
    expect(wiki('[[Page#Part]]')).toBe('{Page|-}');
    expect(wiki('[[[a]]')).toBe('{[a|-}');
    expect(wiki('[[a|[[b]]')).toBe('{a|[[b}');
    expect(wiki('[[]] [[|x]] [[a|]] [[a]')).toBe('[[]] [[|x]] [[a|]] [[a]');
    expect(wiki('[[a#b#c]]')).toBe('{a|-}');
    expect(wiki('[[a#b]c]] [[d]]')).toBe('[[a#b]c]] {d|-}');
  });

  it('parses ATX headings and closing sequences', () => {
    expect(parseAtxHeading('## Title')).toEqual({ depth: 2, content: 'Title' });
    expect(parseAtxHeading('   ###\tT')).toEqual({ depth: 3, content: 'T' });
    expect(parseAtxHeading('    # code')).toBeNull();
    expect(parseAtxHeading('####### seven')).toBeNull();
    expect(parseAtxHeading('#Title')).toBeNull();
    expect(parseAtxHeading('#')).toBeNull();
    expect(parseAtxHeading('# ')).toBeNull();
    expect(parseAtxHeading('#  ')).toEqual({ depth: 1, content: ' ' });
    expect(parseAtxHeading('# a\rb')).toBeNull();
    expect(parseAtxHeading('# a b')).toBeNull();
    expect(stripAtxClosingSequence('Title ##')).toBe('Title');
    expect(stripAtxClosingSequence('Title \t#')).toBe('Title');
    expect(stripAtxClosingSequence('Title#')).toBe('Title#');
    expect(stripAtxClosingSequence('C# ')).toBe('C# ');
    expect(stripAtxClosingSequence(' #')).toBe('');
    expect(stripAtxClosingSequence('#')).toBe('#');
  });

  it('parses code fences and block markers', () => {
    expect(parseCodeFence('```ts')).toEqual({ marker: '```', info: 'ts' });
    expect(parseCodeFence('   ~~~~')).toEqual({ marker: '~~~~', info: '' });
    expect(parseCodeFence('``')).toBeNull();
    expect(parseCodeFence('    ```')).toBeNull();
    expect(parseCodeFence('```a ')).toBeNull();
    expect(wikiCodeFence('```', null)).toBe('```');
    expect(wikiCodeFence('````', '```')).toBeNull();
    expect(wikiCodeFence('``` x', '```')).toBe('```');
    expect(wikiCodeFence('``` a`b', null)).toBeNull();
    expect(stripBlockMarker('## Title')).toBe('Title');
    expect(stripBlockMarker('> quote')).toBe('quote');
    expect(stripBlockMarker('  - [x] done')).toBe('done');
    expect(stripBlockMarker('* [ ]  todo')).toBe('todo');
    expect(stripBlockMarker('- [y] no')).toBe('[y] no');
    expect(stripBlockMarker('- [x]')).toBe('[x]');
    expect(stripBlockMarker('12) step')).toBe('step');
    expect(stripBlockMarker('3.5 no')).toBe('3.5 no');
    expect(stripBlockMarker('####### no')).toBe('####### no');
    expect(stripBlockMarker('    - deep')).toBe('    - deep');
    expect(stripBlockMarker('-no')).toBe('-no');
  });

  it('trims trailing characters', () => {
    expect(trimEndChar('/a/b///', '/')).toBe('/a/b');
    expect(trimEndChar('///', '/')).toBe('');
    expect(trimEndChar('a/b', '/')).toBe('a/b');
  });
});

describe('Markdown source helpers built on the scanners', () => {
  it('keeps heading text, ids and plain text unchanged', () => {
    expect(
      headingText('**Bold** [[Page#x|Nhãn]] ![i](u) [l](v) <b>t</b> \\#')
    ).toBe('Bold Nhãn i l t #');
    expect(
      extractWikiHeadings('# One #\n```\n# not\n```\n## Two [x](y) ##\n#### C#')
    ).toEqual([
      { depth: 1, text: 'One', id: 'wiki-heading-one' },
      { depth: 2, text: 'Two x', id: 'wiki-heading-two-x' },
      { depth: 4, text: 'C#', id: 'wiki-heading-c' },
    ]);
    expect(
      markdownToPlainText(
        '- [x] **Task** <i>with</i> [[Page|label]] and [link](https://a.b)'
      )
    ).toBe('Task with label and link');
    expect(slugifyWikiSegment('  Hướng dẫn -- Đà Lạt!! ')).toBe(
      'huong-dan-da-lat'
    );
    expect(slugifyWikiSegment('---')).toBe('page');
    expect(slugifyWikiSegment(`${'a'.repeat(99)} b`)).toBe('a'.repeat(99));
    expect(safeWikiRenderHref('/en/ws/wiki/page', ['/en/ws/wiki///'])).toBe(
      '/en/ws/wiki/page'
    );
    expect(safeWikiRenderHref('/en/ws/wiki/page', ['///'])).toBeNull();
  });

  it('stays linear on pathological input', () => {
    const size = 200_000;
    const inputs = [
      '<'.repeat(size),
      '!['.repeat(size / 2),
      '['.repeat(size),
      '[a]'.repeat(size / 3),
      '[a]('.repeat(size / 4),
      '[[a|'.repeat(size / 4),
      '[[a#'.repeat(size / 4),
      '[[a|]x'.repeat(size / 6),
      `# ${' '.repeat(size)} a`,
      `# a${' '.repeat(size)}x`,
      `\`\`\`${'`'.repeat(size)} `,
      `${' '.repeat(size)}#`,
      `${'-'.repeat(size)}a`,
      `${'/'.repeat(size)}a`,
      `- ${' '.repeat(size)}[x${' '.repeat(size)}`,
    ];
    const started = performance.now();
    for (const input of inputs) {
      headingText(input);
      extractWikiHeadings(input);
      markdownToPlainText(input);
      slugifyWikiSegment(input);
      stripAtxClosingSequence(input);
      safeWikiRenderHref(`/x${input}`, [input]);
    }
    // Linear work here takes milliseconds; the old patterns took minutes.
    expect(performance.now() - started).toBeLessThan(2_000);
  });
});
