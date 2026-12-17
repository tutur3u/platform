// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { fitMailDocument, watchMailOverflow } from './mail-message-fit';

function fit(html: string) {
  const page = new DOMParser().parseFromString(html, 'text/html');
  fitMailDocument(page);
  return page;
}

it('lets a fixed desktop layout shrink but not outgrow its design', () => {
  const page = fit(
    '<table width="640"><tr><td style="width:600px">Hello</td></tr></table>'
  );
  const table = page.querySelector('table')!;
  expect(table.hasAttribute('width')).toBe(false);
  expect(table.classList.contains('mail-fluid-table')).toBe(true);
  expect(table.getAttribute('style')).toContain('max-width:640px');
  expect(page.querySelector('td')!.getAttribute('style')).toBe(
    'width:100%!important;max-width:600px!important'
  );
});

it('keeps a thumbnail whole and scales a banner by its shape', () => {
  const page = fit(
    '<img id="thumb" width="80" height="80"><img id="hero" width="640" height="240">'
  );
  expect(page.querySelector('#thumb')!.getAttribute('style')).toBe(
    'max-width:80px!important'
  );
  const hero = page.querySelector('#hero')!;
  expect(hero.classList.contains('mail-fluid-image')).toBe(true);
  expect(hero.getAttribute('style')).toContain('aspect-ratio:640 / 240');
});

it('frees tall fixed blocks, collapses spacers and breaks only long runs', () => {
  const page = fit(
    `<table><tr><td id="gap">&nbsp;</td><td height="400">Text</td></tr></table>
     <p id="short">Plain words</p><p id="long">${'x'.repeat(60)}</p>`
  );
  expect(page.querySelector('#gap')!.className).toBe('mail-spacer');
  expect(page.querySelector('[height]')!.className).toBe('mail-auto-height');
  expect(page.querySelector('#short')!.className).toBe('');
  expect(page.querySelector('#long')!.className).toBe('mail-long-word');
});

it('adds no element, link or source and runs once', () => {
  const html =
    '<a href="https://example.com/a">A</a><img src="https://example.com/i.png" width="640">';
  const page = fit(html);
  const once = page.body.innerHTML;
  fitMailDocument(page);
  expect(page.body.innerHTML).toBe(once);
  expect(page.body.querySelectorAll('*')).toHaveLength(2);
  expect(page.querySelector('a')!.getAttribute('href')).toBe(
    'https://example.com/a'
  );
  expect(page.querySelector('img')!.getAttribute('src')).toBe(
    'https://example.com/i.png'
  );
});

it('marks a wide table only while it has columns left to scroll to', () => {
  const page = fit('<table><tr><td>Wide</td></tr></table>');
  const { body, documentElement: root } = page;
  let width = 900;
  Object.defineProperty(body, 'scrollWidth', { get: () => width });
  Object.defineProperty(body, 'clientWidth', { value: 360 });
  watchMailOverflow(page);
  expect(root.hasAttribute('data-mail-more')).toBe(true);

  body.scrollLeft = 540;
  body.dispatchEvent(new Event('scroll'));
  expect(root.hasAttribute('data-mail-more')).toBe(false);

  body.scrollLeft = 0;
  body.dispatchEvent(new Event('scroll'));
  expect(root.hasAttribute('data-mail-more')).toBe(true);

  width = 360;
  watchMailOverflow(page);
  expect(root.hasAttribute('data-mail-more')).toBe(false);
});
