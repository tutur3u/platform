import { expect, test } from 'bun:test';
import { parseHTML } from 'linkedom';
import type { Picture } from '../../src/shared/news/entries';
import NewsMarkdown from '../src/ui/app/settings/news-markdown';
import { isMarkdown, NewsText } from '../src/ui/app/settings/news-text';
import { drawNews } from './news-drawn';

const page = (html: string) =>
  parseHTML(`<!doctype html><html><body>${html}</body></html>`).document;
const written = (text: string, change = {}) =>
  page(drawNews(<NewsMarkdown text={text} change={change} />));

test('a text without signs stays as it is', () => {
  const text = 'Costs 3 * 4 for snake_case. “Apps” is #1 – it’s 50% faster.';
  expect(isMarkdown(text)).toBe(false);
  const html = drawNews(<NewsText text={text} change={{}} />);
  expect(page(html).querySelector('p')?.textContent).toBe(text);
});

test('the first render already has the final list, heading and link', () => {
  const text = '### Faster\n\n- **Open** a [page](/apps)\n- Close it';
  const document = page(drawNews(<NewsText text={text} change={{}} />));
  expect(document.querySelector('h5')?.textContent).toBe('Faster');
  expect(
    [...document.querySelectorAll('li')].map((item) => item.textContent)
  ).toEqual(['Open a page', 'Close it']);
  expect(document.querySelector('button')?.textContent).toBe('page');
});

test('headings, bold words, lists and code have their looks', () => {
  const document = written(
    '## Faster\n\nIt is **quick**, see `open`.\n\n- One\n- Two\n\n1. First\n\n```\nlet a = 1;\nlet b = 2;\n```'
  );
  const words = (name: string) =>
    [...document.querySelectorAll(name)].map((it) => it.textContent?.trim());
  expect(words('h5')).toEqual(['Faster']);
  expect(words('strong')).toEqual(['quick']);
  expect(words('ul.list-disc > li')).toEqual(['One', 'Two']);
  expect(words('ol.list-decimal > li')).toEqual(['First']);
  expect(words('p code')).toEqual(['open']);
  expect(words('pre code')).toEqual(['let a = 1;\nlet b = 2;']);
});

test('a link opens in the app or in the browser, and any other is only words', () => {
  const document = written(
    [
      '[Storage](/settings/storage)',
      '[Apps](/apps)',
      '[Site](https://example.com/bread)',
      '[Old](http://example.com/)',
      '[Named](https://name@example.com/)',
      '[Mail](mailto:a@example.com)',
      '[Script](javascript:alert(1))',
      '[Other](/api/records)',
    ].join('\n\n')
  );
  const links = [...document.querySelectorAll('a')].map((link) => [
    link.textContent,
    link.getAttribute('href'),
    link.getAttribute('target'),
  ]);
  expect(links).toEqual([
    ['Storage', '#/settings/storage', null],
    ['Site', 'https://example.com/bread', '_blank'],
  ]);
  expect(document.querySelector('button')?.textContent).toBe('Apps');
  for (const words of ['Old', 'Named', 'Mail', 'Script', 'Other'])
    expect(document.body.textContent).toContain(words);
});

test('tags of HTML in a text make nothing on the page', () => {
  const document = written(
    [
      'Before',
      '<a href="https://example.com/raw">',
      '<img src="/news/raw.webp" alt="Raw">',
      '<details open><summary>More</summary></details>',
      '<div class="box"></div>',
      '<table><tr><td>Cell</td></tr></table>',
      '<form><input name="word"><button>Send</button></form>',
      '<script>globalThis.wasRun = true</script>',
      '<!-- A note -->',
      'Words with <a href="https://example.com/in">inside</a> and <button>pressed</button>.',
      'After',
    ].join('\n\n')
  );
  const made = document.querySelectorAll(
    'a, img, details, summary, .box, table, td, form, input, button, script'
  );
  expect([...made].map(({ localName }) => localName)).toEqual([]);
  const words = document.body.textContent ?? '';
  expect(words).not.toContain('Raw');
  expect(words).not.toContain('A note');
  expect(words).toContain('Before');
  expect(words).toContain('Words with inside and pressed.');
  expect(words).toContain('After');
});

const picture = (dark: boolean): Picture => ({
  file: `12-week-${dark ? 'dark' : 'light'}-en.webp`,
  dark,
  language: 'en',
  width: 1380,
  height: 980,
});

test('a text shows its own picture with a fixed size, and no other', () => {
  const text = [
    '![A week](/news/week.webp)',
    '![Another](/news/month.webp)',
    '![Far away](https://example.com/far.webp)',
    '<img src="/news/raw.webp" alt="Raw">',
  ].join('\n\n');
  const own = {
    picture: 'week',
    pictures: [picture(false), picture(true)],
  };
  const document = written(text, own);
  const shown = [...document.querySelectorAll('img')].map((img) =>
    ['src', 'width', 'height', 'alt'].map((name) => img.getAttribute(name))
  );
  expect(shown).toEqual([
    ['/news/12-week-light-en.webp', '1380', '980', 'A week'],
    ['/news/12-week-dark-en.webp', '1380', '980', 'A week'],
  ]);
  expect(document.body.textContent).toContain('Another');
  expect(document.body.textContent).toContain('Far away');
  // Without its files the build has only the words.
  const none = written(text, { picture: 'week' });
  expect(none.querySelector('img')).toBe(null);
  expect(none.body.textContent).toContain('A week');
});
