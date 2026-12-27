import { expect, test } from 'bun:test';
import { parseHTML } from 'linkedom';
import { renderToStaticMarkup } from 'react-dom/server';
import { SavedMarkdown } from '../src/ui/components/saved-markdown';

function body(text: string) {
  const html = renderToStaticMarkup(<SavedMarkdown text={text} />);
  return parseHTML(`<html><body>${html}</body></html>`).document.body;
}

test('record details keep formatting, line breaks and the very last word', () => {
  const long = 'ổ'.repeat(18000);
  const result = body(
    [
      '**24 Dec 2026:** confirmed.\nDòng tiếp theo',
      '- One\n- Two',
      'Use `a + b` here.',
      long,
      'End.',
    ].join('\n\n')
  );
  // Streamdown 2.8 renders bold text as a styled span, not a strong tag.
  const bold = result.querySelector('[data-streamdown="strong"]');
  expect(bold?.classList.contains('font-semibold')).toBe(true);
  expect(bold?.textContent).toBe('24 Dec 2026:');
  expect(result.querySelector('br')).toBeTruthy();
  expect(result.querySelectorAll('li')).toHaveLength(2);
  expect(result.querySelector('p > code')?.textContent).toBe('a + b');
  expect(result.querySelector('pre')).toBeNull();
  expect(result.textContent).toContain(long);
  expect(result.textContent?.trim().endsWith('End.')).toBe(true);
});

test('addresses are readable and tags remain literal without navigation or loads', () => {
  const url = 'https://example.invalid/' + 'a'.repeat(400);
  const result = body(
    [
      '[Workshop](' + url + ')',
      '![Lantern](https://example.invalid/image.png)',
      '<b>Words</b>',
      '<iframe src="https://example.invalid"></iframe>',
      '<script>void 0</script>',
      '[local](file:///example)',
      '```mermaid\ngraph LR\nA-->B\n```',
    ].join('\n\n')
  );
  for (const word of ['Workshop', url, 'Lantern', '<b>Words</b>', 'A-->B'])
    expect(result.textContent).toContain(word);
  expect(
    result.querySelector(
      'a,b,img,iframe,script,style,video,audio,object,embed,svg,link,form,[src],[srcset],[href]'
    )
  ).toBeNull();
});
