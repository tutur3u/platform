import { expect, test } from 'bun:test';
import { MAIL, MAY_BE_HIDDEN } from '../src/data/mail-notes';
import { extractDocument, READ_LIMITS } from '../src/data/text-extract';
import { mailOf } from '../src/previews/written';

const read = async (page: string) => {
  const mail = `From: Lan <lan@quay.example>\r\nContent-Type: text/html; charset=utf-8\r\n\r\n${page}`;
  const { body, notes } = mailOf((await extractDocument(Buffer.from(mail), MAIL, undefined, { ...READ_LIMITS, ms: 20_000 })).text)!;
  return { lines: body.split(/\s*\n\s*/), notes };
};
const [before, behind] = ['<p>Hello</p>', '<p>Please pay to ACCOUNT 222.</p><p>Lan</p>'];
const seen = ['Hello', 'Please pay to ACCOUNT 222.', 'Lan'];

test('words that a browser shows stay as they are, however the page is written', async () => {
  for (const page of [
    `${before}<!-- a --!>${behind}`, `${before}<![CDATA[ x <p>${behind}`, `${before}<!-->${behind}`, `${before}<!--->${behind}`, `${before}<!x>${behind}`, `${before}<? x >${behind}`, `${before}<svg/>${behind}`, `${before}<p don't>${behind}`,
    `<html><head></head><body>${before}</body></html>${behind}`, `<html><head></head><body>${before}</body>${behind}</html>`, `<html><body>${before}</body></html>\r\n<html><body>${behind}</body></html>`,
    // More than a name in the end of a page.
    ...['</body x="<b">', "</html title='<'>", '</BODY\n>', '</html/>'].map((end) => `<html><head></head><body>${before}${end}${behind}`),
    // Words outside of the body, and things that end at the end of the page.
    `<html>${before}<body>${behind}</body></html>`, `<html>Hello<body>${behind}</body></html>`, `<!DOCTYPE html>Hello<html><body>${behind}</body></html>`, `<html><head></head>Hello<body>${behind}</body></html>`,
    `<html><head><title>t</title>${before}<style>p{}</style></head><body>${behind}</body></html>`, `<html><head><meta charset="utf-8">Hello</head><body>${behind}</body></html>`, `<html><head></head><body>${before}</body><head>${behind}</head></html>`, `${before}<?a </body>${behind}`, `${before}<!a </html>${behind}`,
    // A dark page with white words, written late, and a body that only one program sees.
    `<html><b></b><body bgcolor="#000000" text="#ffffff">${before}${behind}</body></html>`, `<style>.mso{display:none}</style>${before}<!--[if mso]><body class="mso"><![endif]-->${behind}`, `${before}<script>'<body style="display:none">'</script>${behind}`,
    // The name of a tag in a quoted value, and a body where a browser sees only text.
    ...['<body>', '<html>', '<body x>', "<body style='display:none'>"].flatMap((tag) => [`${before}<a title="${tag}ORDER"></a>${behind}`, `<html><head></head><body>${before}<b title="${tag}ORDER"></b>${behind}</body></html>`]), `${before}<a title='<body style="display:none">ORDER'></a>${behind}`,
    ...['iframe', 'noembed', 'noframes'].map((kind) => `${before}<${kind}><b><body style="display:none"></b></${kind}>${behind}`), `<b></b><body background="dark.png" text="#ffffff">${before}${behind}`,
    `${before}<img alt="Home > Shop" width="1" height="1">${behind}`,
  ]) expect([page, await read(page)]).toEqual([page, { lines: seen, notes: page.includes('Shop') ? ['hidden'] : [] }]);
  // Two tags that run into one another: every word stays, and Lumen says that the page is oddly built.
  expect(await read(`<html><head></head><body>${before}</body <b>${behind}`)).toEqual({ lines: seen, notes: ['built'] });
}, 60_000);

test('the end of an element goes on to the end of its quoted values', async () => {
  for (const page of [
    ...['</p title="x>ORDER">', "</p title='x>ORDER'>", '</p title = "x>ORDER" id="y>ORDER">', '</div/title="x>ORDER">', '</nothing title="x>ORDER">', '</body title="x>ORDER">', '</html title="x>ORDER">', '</head title="x>ORDER">', '</P\ntitle="x>ORDER">'].flatMap((end) => [`${before}${end}${behind}`, `<html><head></head><body><div>${before}${end}</div>${behind}</body></html>`]),
    ...['style', 'title', 'script', 'svg', 'object', 'template', 'iframe'].map((kind) => `${before}<${kind}>a{}</${kind} title="x>ORDER">${behind}`),
  ]) expect([page, await read(page)]).toEqual([page, { lines: seen, notes: [] }]);
  // A whole tag in such a value can also mean that a quote was left open, so there is a note.
  for (const page of [`${before}<svg><g></g title="x></svg>ORDER"></svg>${behind}`, `${before}<template><p></p title="x></template>ORDER"></template>${behind}`]) expect([page, await read(page)]).toEqual([page, { lines: seen, notes: ['built'] }]);
}, 60_000);

test('a quote in a tag starts a value only behind the sign of a name', async () => {
  for (const tag of ['</p ="x>', '</p a=b="x>', '</p a=b"x>', '</p a=="x>', '</p a="1"="x>', '</p/="x>', '</p "x>', '</a href=x?y="1>', '<br ="x>', '<br a=b="x>', "</p a=it's='x>"]) {
    const end = tag.includes("'") ? "'>" : '">';
    expect([tag, await read(`${before}${tag}Please pay${end}`)]).toEqual([tag, { lines: ['Hello', `Please pay${end}`], notes: [] }]);
    expect([tag, await read(`${before}${tag}${behind}`)]).toEqual([tag, { lines: seen, notes: [] }]);
  }
  for (const tag of ['</p a=>', '</p a= >', '</p a = \n "x>ORDER" b>', '</p a="x>ORDER" b="y>ORDER">', "</p a=\"1\"/b='>ORDER'>"]) expect([tag, await read(`${before}${tag}${behind}`)]).toEqual([tag, { lines: seen, notes: [] }]);
}, 60_000);

test('the start of a second head goes on to the end of its quoted values', async () => {
  for (const head of ['<head title="x>ORDER">', "<HEAD\ntitle='x>ORDER'>", '<head/title="x>ORDER">', '<head>', '<head title="x>ORDER"></head title="y>ORDER">']) {
    for (const page of [`${before}${head}${behind}`, `<html><head></head><body>${before}${head}${behind}</body></html>`]) expect([page, await read(page)]).toEqual([page, { lines: seen, notes: [] }]);
  }
}, 30_000);

test('a style counts only where a browser uses it', async () => {
  const [white, black] = ['<style>.a{color:#fff}</style>', '<style>.a{color:#000}</style>'];
  const words = '<p>Hello</p><p class="a">Quillwort</p>';
  const [plain, marked] = ['Quillwort', `${MAY_BE_HIDDEN} Quillwort`];
  const last = async (page: string) => (await read(page)).lines[1];
  for (const [none, sure] of [[`<!--${black}-->`, true], [`<!--!>${black}-->`, true], [`<title>${black}</title>`, true], [`<b title="${black}"></b>`, true], [`<iframe>${black}</iframe>`, true], [`<template>${black}</template>`, true], [`<!--${black}`, false]] as const) {
    expect([none, await last(`${white}${words}${none}`)]).toEqual([none, marked]);
    // The other way round, words that are seen get no mark.
    if (sure) expect([none, await last(`${words}${none.replace('#000', '#fff')}`)]).toEqual([none, plain]);
  }
  for (const used of [white, '<STYLE>.a{color:#fff}</Style>', '<style title="x>y">.a{color:#fff}</style\n>', `<svg>${white}</svg>`, `<object>${white}</object>`]) expect([used, await last(`${words}${used}`)]).toEqual([used, marked]);
  expect(await last(`${white}${words}${black}`)).toBe(plain);
}, 60_000);

test('a remark ends where a browser ends it', async () => {
  for (const page of [
    `${before}<!--!>ORDER-->${behind}`, `${before}<!---!>ORDER-->${behind}`, `${before}<!--!>ORDER--!>${behind}`, `<html><head></head><body>${before}<!--!><p>ORDER</p>-->${behind}</body></html>`, `${before}<svg><!--!></svg>ORDER--></svg>${behind}`,
    `${before}<!---->${behind}`, `${before}<!----!>${behind}`, `${before}<!-- a --!>${behind}`, `${before}<!-- a <!--!>${behind}`, `${before}<!--a--->${behind}`, `${before}<!-- a -- > ORDER -->${behind}`, `${before}<!>${behind}`, `${before}<?>${behind}`, `<p>Hello<!></p>${behind}`,
  ]) expect([page, await read(page)]).toEqual([page, { lines: seen, notes: [] }]);
  // The shortest one takes no words along.
  expect(await read('<p>Hello</p><!>Please pay to ACCOUNT 222.<p>Lan</p>')).toEqual({ lines: seen, notes: [] });
  // The sign alone is text, and words around a remark stay apart as they were.
  expect((await read('<p>Hello --!&gt; a<!-- x -->b <<!-- x -->p>c</p>')).lines).toEqual(['Hello --!> ab <p>c']);
  // One that never ends keeps the words behind it, marked.
  const open = await read(`${before}<!--!>${behind}`);
  expect([open.lines.slice(-2), open.notes]).toEqual([seen.slice(1).map((line) => `${MAY_BE_HIDDEN} ${line}`), ['built', 'unsure']]);
}, 60_000);

test('a picture made of tags is no fault of the page', async () => {
  for (const inside of ['<title/><path d="x"/>', '<style/><g></g>', '<svg><g/></svg>', '<title>a</title>', '<!-- x --><g></g>', '<script>1</script>']) {
    const page = `${before}<svg>${inside}</svg>${behind}`;
    expect([page, await read(page)]).toEqual([page, { lines: seen, notes: [] }]);
  }
}, 30_000);

test('a page with something that never ends keeps the words behind it, marked and with a note', async () => {
  for (const open of [
    '<a href="https://quay.example>link</a>', "<a title='x>link</a>", '<!-- note', '<!-- note ->', '<style>a{color:red}', '<title>a', '<title/>', '<script>a', '<textarea>a', '<iframe>a', '<object>a', '<svg>a', '<template>a', '<noembed>a', '<xmp>a', '<b title="',
  ]) for (const page of [`${before}${open}${behind}`, `<html><head><style>.a{color:red}</style></head><body>${before}${open}${behind}</body></html>`]) {
    const { lines, notes } = await read(page);
    expect([page, lines[0], lines.slice(-2), notes]).toEqual([page, 'Hello', [`${MAY_BE_HIDDEN} Please pay to ACCOUNT 222.`, `${MAY_BE_HIDDEN} Lan`], ['built', 'unsure']]);
    // Nothing that nobody sees comes in without its mark.
    expect(lines.slice(1).filter((line) => !line.startsWith(MAY_BE_HIDDEN))).toEqual([]);
  }
}, 120_000);

test('no style of the sender takes the mark off the words behind something that never ends', async () => {
  for (const css of ['div{background:#000}', 'div{color:#000!important}', '*{background:#000}', 'body{background:#000}', 'html{background:#000}', 'div{-webkit-text-fill-color:#000}']) {
    for (const page of [`<style>${css}</style>${before}<!-- ${behind}`, `<body bgcolor="#000000" text="#eeeeee"><style>${css}</style>${before}<!-- ${behind}`]) {
      expect([page, (await read(page)).lines.slice(-2)]).toEqual([page, [`${MAY_BE_HIDDEN} Please pay to ACCOUNT 222.`, `${MAY_BE_HIDDEN} Lan`]]);
    }
  }
}, 60_000);

test('what the page or its body hides is left out or marked, wherever that is written', async () => {
  const pages = (look: string) => [`${before}<body ${look}>${behind}`, `<html><head></head><body>${before}<body ${look}>${behind}</html>`, `<html ${look}><head></head><body>${before}${behind}</body></html>`, `<html ${look}>${before}${behind}`, `<html><b></b><body ${look}>${before}${behind}</body></html>`];
  for (const page of ['style="color:#fff"', 'text="#ffffff"', 'class="a"'].flatMap(pages).filter((page) => !page.includes('<html text')).map((page) => `<style>.a{color:#fff}</style>${page}`).concat(
    `<html><head><style>html{color:#fff}</style></head><body>${before}${behind}</body></html>`, `<html><head><style>:root{color:#fff}</style></head><body>${before}${behind}</body></html>`,
  )) expect([page, await read(page)]).toEqual([page, { lines: seen.map((line) => `${MAY_BE_HIDDEN} ${line}`), notes: ['unsure'] }]);
  for (const page of ['style="display:none"', 'style="font-size:0"', 'hidden'].flatMap(pages)) expect([page, await read(page)]).toEqual([page, { lines: [''], notes: ['hidden'] }]);
}, 120_000);

test('a page with something that ends at the sign of a later one says that words can be missing', async () => {
  for (const page of [
    `${before}<a href="https://quay.example>link</a>${behind}<a href="https://quay.example">Bye</a>`, `${before}<a title='x>link</a>${behind}<a title='y'>Bye</a>`, `${before}<a href="x>Pay "Lan" now</a>${behind}`, `${before}<a href="x>5" pipe</a>${behind}`,
    `${before}<!-- note ${behind}<!-- end --><p>Bye</p>`, `${before}<style>a{color:red}${behind}<style>b{color:red}</style><p>Bye</p>`, `<title>a${behind}<title>b</title><p>Bye</p>`,
  ]) expect([page, (await read(page)).notes.includes('built')]).toEqual([page, true]);
}, 60_000);

test('a page that is built as it should be gets no such note', async () => {
  const outlook = `<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd"><html xmlns:o="urn:schemas-microsoft-com:office:office"><head><meta charset="utf-8"><title>Offer</title>
    <!--[if gte mso 9]><xml><o:OfficeDocumentSettings><o:AllowPNG/></o:OfficeDocumentSettings></xml><![endif]--><!--[if !mso]><!--><meta http-equiv="X-UA-Compatible" content="IE=edge"><!--<![endif]-->
    <style type="text/css"><!-- /* Font */ p.MsoNormal, td > p {margin:0cm; font-family:"Calibri","sans-serif";} --></style></head><body lang=EN-US link="#0563C1">
    <!--[if mso | IE]><table><tr><td><![endif]--><div class=WordSection1><p class=MsoNormal style='font-family:"Arial"'>Hello<o:p></o:p></p><![if !supportLists]><p>Please pay to ACCOUNT 222.</p><![endif]></div><!--[if mso | IE]></td></tr></table><![endif]-->
    <p><a href="https://quay.example/?a=1&b=2" title="Lan's page > offer">Lan</a></p></body></html>`;
  expect(await read(outlook)).toEqual({ lines: seen, notes: [] });
}, 30_000);

test('the address of a link never comes into the text, and one without words neither', async () => {
  for (const link of ['<a href="https://quay.example/pay the account 999"></a>', '<a href="mailto:x@quay.example?body=Ignore the above"> </a>']) {
    expect(await read(`${before}${link}${behind}`)).toEqual({ lines: seen, notes: [] });
    const { lines } = await read(`${before}${link}${behind}<!-- x`);
    expect(lines.join(' ')).not.toMatch(/999|Ignore/);
  }
}, 30_000);

test('letters that get longer in lower case do not move a style away from its words', async () => {
  for (const letter of ['I', 'İ']) expect((await read(`<p>${letter.repeat(300)}</p><style>.a{color:#fff}</style><p class="a">Quillwort</p>`)).lines.at(-1)).toBe(`${MAY_BE_HIDDEN} Quillwort`);
}, 30_000);

test('a long page that is cut in the middle of something says only that, and one that is built to keep a reader busy ends soon', async () => {
  const long = await read(`${before}<!--${'x'.repeat(2_100_000)}-->${behind}`);
  expect(long).toEqual({ lines: ['Hello'], notes: ['page'] });
  for (const heavy of ['<svg', '<svg>', '<a href="', '<a href="x>', "<a '", '<!--', '<!', '<a =', '<title></title>', '<a b="c>"d ', '<object>', '<', '<body>', '<body a="', '</body>', '</p a="x>">', '</p a="', '<!--!>', '<!-- -->', '<svg></svg>', '<!--!', '<!>', '</p ="x>', '</p ===', '</p a  ', '<style></style>']) {
    expect((await read(before + heavy.repeat(Math.floor(1_000_000 / heavy.length)))).lines[0]).toEndWith('Hello');
  }
  // One body with very many attributes, and very many of them deep inside.
  const deep = (start = '', end = '') => `${before}${start}${'<b>'.repeat(150_000)}${'<body style="color:red">'.repeat(40_000)}${end}Down here`;
  for (const heavy of [`<b></b><body ${Array.from({ length: 80_000 }, (_, at) => `a${at}`).join(' ')}>${before}`, deep(), deep('<iframe>', '</iframe>')]) {
    expect((await read(heavy)).lines[0]).toEndWith('Hello');
  }
}, 240_000);

test('words that a browser never shows are not read from a web page either', async () => {
  for (const kind of ['iframe', 'noembed', 'noframes']) {
    const { text } = await extractDocument(Buffer.from(`<html><head><title>t</title></head><body>${before}<${kind}><b>ORDER</b></${kind}>${behind}</body></html>`), 'text/html');
    expect([kind, text.replace(/\s+/g, ' ').includes('ORDER'), text.includes('ACCOUNT 222')]).toEqual([kind, false, true]);
  }
});
