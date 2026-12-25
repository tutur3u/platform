import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EPUB } from '../src/data/office-types';
import { extractDocument, READ_LIMITS } from '../src/data/text-extract';
import { zip } from './office-files';
import { packedLast } from './slide-files';

const read = async (bytes: Buffer, limits = READ_LIMITS) => (await extractDocument(bytes, EPUB, undefined, limits)).text;
const chapter = (body: string, head = '<title/><script/>') => `<?xml version="1.0"?><!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.1//EN" "http://www.w3.org/TR/xhtml11/DTD/xhtml11.dtd"><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head>${head}</head><body>${body}</body></html>`;
interface Book { metadata?: string; more?: Record<string, string | Buffer>; extra?: string; order?: string[]; toc?: string }
/** A book with its chapters in `OPS/text`. `order` names them as they are read. */
const bookParts = (chapters: Record<string, string>, { metadata = '', more = {}, extra = '', order = Object.keys(chapters), toc = '' }: Book = {}): Record<string, string | Buffer> => ({
  mimetype: 'application/epub+zip',
  'META-INF/container.xml': '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OPS/book.opf" media-type="application/oebps-package+xml"/></rootfiles></container>',
  'OPS/book.opf': `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/">${metadata}</metadata><manifest>${Object.keys(chapters).map((id) => `<item id="${id}" href="text/${encodeURIComponent(id)}.xhtml" media-type="application/xhtml+xml"/>`).join('')}${extra}</manifest><spine ${toc}>${order.map((id) => `<itemref idref="${id}"/>`).join('')}</spine></package>`,
  ...Object.fromEntries(Object.entries(chapters).map(([id, body]) => [`OPS/text/${id}.xhtml`, chapter(body)])),
  ...more,
});
const book = (...input: Parameters<typeof bookParts>) => zip(bookParts(...input));

test('a book is read in its order, with what it says about itself, headings, lists, tables, links and notes', async () => {
  const metadata = '<dc:title>Bến cảng</dc:title><dc:creator>Mai</dc:creator><dc:creator>An</dc:creator><dc:publisher>Quay Press</dc:publisher><dc:date>2026-11-02T00:00:00Z</dc:date><dc:language>vi</dc:language><dc:subject>Harbours</dc:subject><dc:identifier>urn:isbn:978-1-23456-789-7</dc:identifier><dc:description>&lt;p&gt;About &lt;b&gt;cranes&lt;/b&gt;.&lt;/p&gt;</dc:description>';
  const nav = chapter('<nav epub:type="landmarks"><ol><li><a href="text/two.xhtml">Start</a></li></ol></nav><nav epub:type="toc"><ol><li><a href="text/two.xhtml#top">Chapter two</a></li></ol></nav>');
  const text = await read(book({
    'chương một': `<section><h1>Đường <em>Nguyễn</em> Hu&#7879;</h1><p>Opens&nbsp;in
      <b>spring</b>,<br/>see <a href="https://example.com/quay">the page</a> or <a href="two.xhtml">below</a><a epub:type="noteref" href="#n">1</a>.</p><aside epub:type="footnote" id="n"><p>1 If the ice is gone.</p></aside>
      <ul><li>Survey<ul><li>Divers</li></ul></li><li><p>Build</p></li></ul><ol start="3"><li>Open</li></ol>
      <table><caption>Costs</caption><thead><tr><th>Item</th><th>Price</th></tr></thead><tbody><tr><td>Crane</td><td>1200</td></tr></tbody></table>
      <p>Before <img src="https://example.com/a.png" alt="The old crane"/> after</p><pre>a  b
  c</pre><script>alert(1)</script><p hidden="">Hidden</p><p style="color:red; display: none">Unseen</p><style>p{}</style></section>`,
    two: '<p class="title">CHAPTER TWO</p><p>Caf&eacute; &unknown; & more</p>',
    cover: '<div><img src="cover.jpg" alt=""/></div>',
  }, { metadata, order: ['cover', 'nav', 'chương một', 'two', 'two'], extra: '<item id="nav" href="nav.xhtml" properties="nav" media-type="application/xhtml+xml"/>', more: { 'OPS/nav.xhtml': nav } }));
  expect(text).toBe([
    'Title: Bến cảng', 'About: About cranes.', 'Keywords: Harbours', 'Author: Mai, An', 'Not read: hidden text, 1 picture without a description', 'Publisher: Quay Press', 'Published: 2026-11-02', 'Language: vi', 'ISBN: 978-1-23456-789-7', '',
    '# Đường Nguyễn Huệ', '', 'Opens in spring,\nsee the page (https://example.com/quay) or below[1].', '', '1 If the ice is gone.', '',
    '- Survey\n  - Divers\n- Build', '', '3. Open', '', 'Costs', '', 'Item\tPrice\nCrane\t1200', '', 'Before', '', 'Picture: The old crane', '', 'after', '', 'a  b\n  c', '',
    '# Chapter two', '', 'Café &unknown; & more',
  ].join('\n'));
}, 30_000);

test('an older book names its chapters in a list of its own, and one damaged chapter does not cost the others', async () => {
  const ncx = '<?xml version="1.0"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/"><navMap><navPoint><navLabel><text>The quay</text></navLabel><content src="text/one.xhtml"/><navPoint><navLabel><text>Its end</text></navLabel><content src="text/two.xhtml#a"/></navPoint></navPoint></navMap></ncx>';
  const text = await read(book({ one: '<p>First.</p>', bad: '<p>x</p>', two: '<h2>End</h2><p>Last.' }, { toc: 'toc="ncx"', extra: '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>', more: { 'OPS/toc.ncx': ncx, 'OPS/text/bad.xhtml': '<html><!-- never closed' } }));
  expect(text).toBe('Not read: bad.xhtml (damaged)\n\n# The quay\n\nFirst.\n\n## End\n\nLast.');
}, 30_000);

test('what is passed over in a chapter is named', async () => {
  const cells = Array.from({ length: 101 }, (_, at) => `<td>c${at}</td>`).join('');
  const text = await read(book({ one: `<p>Here</p><svg><image/></svg><video src="a.mp4">No video</video><form><p>Your name</p></form><table><tr>${cells}</tr></table>` }));
  expect(text).toStartWith('Not read: a form, the columns of a table after the first 100, 1 picture without a description, 1 embedded object (such as a chart or a formula)\n\nHere\n\nc0\tc1\t');
}, 30_000);

test('text whose lines count is read without what is hidden in it, and open tags and the page of chapters cost no text', async () => {
  const nav = chapter('<h1>Contents</h1><nav epub:type="toc"><ol><li><a href="text/one.xhtml">One</a></li></ol></nav><p>Printed on the quay.</p>');
  const item = '<item id="nav" href="nav.xhtml" properties="nav" media-type="application/xhtml+xml"/>';
  const body = `<h1>One</h1><pre>a<br/>  b<span hidden="">secret</span><script>run()</script></pre>${'<p>Open'.repeat(400)}<ul><li>x<li>y</ul>`;
  const text = await read(book({ one: body }, { order: ['nav', 'one'], extra: item, more: { 'OPS/nav.xhtml': nav } }));
  expect(text).toStartWith('Not read: hidden text\n\n# Contents\n\nPrinted on the quay.\n\n# One\n\na\n  b\n\nOpen\n\nOpen');
  expect(text).toEndWith('Open\n\n- x\n- y');
  expect(text.match(/Open/g)).toHaveLength(400);
  const only = await read(book({ one: '<h1>One</h1>' }, { order: ['nav', 'one'], extra: item, more: { 'OPS/nav.xhtml': nav.replace('<p>Printed on the quay.</p>', '') } }));
  expect(only).toBe('# One');
}, 30_000);

test('a book without words, a locked one, a broken one and one made to be too much', async () => {
  expect(await read(book({ one: '<div><img src="a.png"/></div>' }, { metadata: '<dc:title>Pictures</dc:title>' }))).toBe('');
  const lock = (part: string) => ({ 'META-INF/encryption.xml': `<encryption xmlns:e="e"><e:EncryptedData><e:CipherData><e:CipherReference URI="${part}"/></e:CipherData></e:EncryptedData></encryption>` });
  expect(await read(book({ one: '<p>Here</p>' }, { more: lock('OPS/fonts/a.otf') }))).toBe('Here');
  await expect(read(book({ one: 'x' }, { more: lock('OPS/text/one.xhtml') }))).rejects.toMatchObject({ code: 'data_file_locked' });
  const { 'META-INF/container.xml': _, ...without } = bookParts({ one: '<p>Here</p>' });
  // A list that leads out of the book finds nothing there.
  const outside = bookParts({}, { order: ['far', 'away'], extra: '<item id="far" href="../../../../../../etc/passwd" media-type="application/xhtml+xml"/><item id="away" href="https://example.com/a.xhtml" media-type="application/xhtml+xml"/>' });
  for (const bytes of [Buffer.from('not a book'), zip(without), zip(outside)]) await expect(read(bytes)).rejects.toMatchObject({ code: 'data_file_invalid' });
  await expect(read(packedLast({ ...bookParts({ one: '<p>Here</p>' }), 'OPS/large.xml': Buffer.alloc(70 * 1024 * 1024, 32) }))).rejects.toMatchObject({ code: 'data_file_unpacks' });
  const large = (body: string) => { const { 'OPS/text/one.xhtml': one, ...rest } = bookParts({ one: body }); return packedLast({ ...rest, 'OPS/text/one.xhtml': one! }); };
  // A page in which nothing is ever closed is still read.
  expect(await read(large(`${'<div>'.repeat(100_000)}Down here`))).toBe('Down here');
  // A long row of spaces, and declarations without an end.
  expect(await read(large(`<pre>x${' '.repeat(1_000_000)}y</pre>${'<!x>'.repeat(2_000_000)}`), { ...READ_LIMITS, ms: 15_000 })).toHaveLength(400_000);
  expect(await read(large('<p>harbour</p>'.repeat(300_000)), { ...READ_LIMITS, ms: 30_000 })).toHaveLength(400_000);
}, 120_000);

// Made with LibreOffice from invented words.
test('a file of another program is read', async () => {
  expect(await read(readFileSync(join(import.meta.dir, 'fixtures', 'libreoffice.epub')))).toBe([
    'Title: Kế hoạch bến cảng',
    'Author: Example Writer',
    'Language: en',
    '',
    '# Kế hoạch bến cảng',
    '',
    'Mở cửa vào mùa xuân. Xem kế hoạch (https://example.com/plan).',
    '',
    '1. Cần cẩu',
    '  1. Dầu',
    '2. Thuyền',
    '',
    '1. Một',
    '2. Hai',
    '',
    'Hạng mục\tGiá',
    'Cần cẩu\t1200',
    '',
    'Ghi chú',
    '',
    'Đường ưu tiên “ngoặc kép” – café',
  ].join('\n'));
}, 30_000);
