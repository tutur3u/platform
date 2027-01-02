import { expect, test } from 'bun:test';
import { parseHTML } from 'linkedom';

// linkedom runs on the htmlparser2 that package.json sets for it, which is newer than the one it asks for.
test('linkedom reads, selects and changes a real page', () => {
  const { document } = parseHTML(`<!doctype html>
    <html lang="vi"><head><title>Giờ học &amp; lịch</title></head><body>
      <!-- a note -->
      <h1 class="top big">Xin chào</h1>
      <ul id="days"><li data-day="1">Thứ Hai<li data-day="2" hidden>Thứ Ba</ul>
      <p>R&amp;D &lt;b&gt; &#9731; <b>bold</b><br>next</p>
      <script>if (1 < 2) document.write("<p>no</p>")</script>
      <table><tr><td>1</td><td>2</td></tr></table>
    </body></html>`);
  expect(document.title).toBe('Giờ học & lịch');
  expect(document.documentElement.getAttribute('lang')).toBe('vi');
  expect(document.querySelector('h1.top')?.textContent).toBe('Xin chào');
  expect([...document.querySelectorAll('#days > li')].map((item) => item.textContent?.trim())).toEqual(['Thứ Hai', 'Thứ Ba']);
  expect(document.querySelector('li[hidden]')?.getAttribute('data-day')).toBe('2');
  expect(document.querySelectorAll('li:not([hidden])')).toHaveLength(1);
  expect(document.querySelector('p')?.textContent).toBe('R&D <b> ☃ boldnext');
  expect(document.querySelectorAll('p')).toHaveLength(1);
  expect([...document.querySelectorAll('table td')].map((cell) => cell.textContent)).toEqual(['1', '2']);
  document.querySelector('script')!.remove();
  expect(document.body.textContent).not.toContain('document.write');
  expect(document.querySelector('p')!.outerHTML).toBe('<p>R&amp;D &lt;b&gt; ☃ <b>bold</b><br>next</p>');
});
