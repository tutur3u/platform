import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { Disclosure, DisclosureTitle } from '../src/ui/components/disclosure';

test('folds keep native controls, grouping and content in both states', () => {
  for (const open of [true, false]) {
    const html = renderToStaticMarkup(
      <Disclosure name="tools" open={open}>
        <DisclosureTitle id="title">Steps</DisclosureTitle>
        <p>Completed</p>
      </Disclosure>
    );
    expect(html).toMatch(/^<details [^>]*name="tools"[^>]*><summary id="title"><svg [^>]*aria-hidden="true"/);
    expect(html).toContain('</svg>Steps</summary><p>Completed</p></details>');
    expect(html.includes(' open=""')).toBe(open);
  }
});
