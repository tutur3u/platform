import { expect, test } from 'bun:test';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openApp } from '../src/app';
import { slidesLeft as english } from '../src/data/en-slides';
import { howRead, withoutNotes } from '../src/data/picture-words';
import { slidesLeft as vietnamese } from '../src/data/vi-slides';
import { LIMITS } from '../src/domain/fields';
import { cutOf, shareOf } from '../src/mind/read-share';
import { PPTX } from '../src/data/office-types';
import { RAW_MAX_TEXT } from '../src/data/raw-types';
import { fileText } from '../src/mind/picture-files';
import { extractDocument, READ_LIMITS } from '../src/data/text-extract';
import { LIBRARY, type Source } from '../src/mind/types';
import { memoryKeychain, temporaryHome } from './helpers';
import { workbook } from './office-files';
import { deck, deckParts, frame, type Link, links, packedLast, paragraph, shape, slide, tableOf } from './slide-files';

const read = async (bytes: Buffer, limits = READ_LIMITS) => (await extractDocument(bytes, PPTX, undefined, limits)).text;

const incomplete = [
  english('2, 4-6'), vietnamese('2, 4-6'),
  'Các trang chiếu còn thiếu một phần hoặc toàn bộ nội dung: 2, 4-6.',
].map((note) => `(${note})\n\nSlide 1\nHarbour`);

test('an answer gets the numbers of missing slides in either language', () => {
  for (const text of incomplete) expect(howRead(text)).toContain('slides 2, 4-6 of the file are not in this text');
  expect(howRead('Slide 1\nHarbour')).toBe('');
});

test('topic words leave out the slide notice in either language', () => {
  for (const text of incomplete) expect(withoutNotes(text).trim()).toBe('Slide 1\nHarbour');
});

test('a long presentation with missing slides has no known total', () => {
  const body = 'x'.repeat(LIMITS.longtext + 1);
  for (const text of incomplete) expect(shareOf(cutOf(text + body))?.total).toBeNull();
  expect(shareOf(cutOf(body))?.total).toBe(body.length);
});

test('slides are read in the order they are shown, with titles, texts, tables and notes', async () => {
  const more = {
    'ppt/slides/_rels/slide1.xml.rels': links(['rId1', 'notesSlide', '../notesSlides/notesSlide1.xml'], ['rId2', 'diagramData', '/ppt/diagrams/data1.xml']),
    'ppt/notesSlides/notesSlide1.xml': slide(`${shape('Ask about the quay &amp; the crane.', 'body')}${shape('7', 'sldNum')}`, '', 'notes'),
    'ppt/diagrams/data1.xml': `<d:dataModel xmlns:d="d" xmlns:a="a"><d:ptLst><d:pt modelId="1"><d:t>${paragraph('Survey')}</d:t></d:pt><d:pt modelId="2"><d:prSet/></d:pt><d:pt modelId="3"><d:t>${paragraph('Build')}</d:t></d:pt></d:ptLst></d:dataModel>`,
  };
  const text = await read(deck([
    slide(`${shape('Costs', 'title')}${tableOf(['Item', 'Price'], ['Tray', '35'], ['', ''])}<p:grpSp>${shape('In a group')}</p:grpSp>${frame('<d:relIds xmlns:d="d" r:dm="rId2" r:lo="rId9"/>')}`),
    slide(`${shape(`<a:p><a:r><a:t>Harbour</a:t></a:r><a:br/><a:r><a:t>plan</a:t></a:r></a:p>`, 'ctrTitle')}${shape(`${paragraph('First point')}${paragraph('Below it', '<a:pPr lvl="1"/>')}<a:p/>`)}${shape('Page 1', 'ftr')}`),
    slide('<p:pic/>'),
    slide(shape('Not shown to anybody'), 'show="0"'),
    slide(`<mc:AlternateContent xmlns:mc="mc"><mc:Choice Requires="x">${shape('Newer')}</mc:Choice><mc:Fallback>${shape('Older')}</mc:Fallback></mc:AlternateContent><mc:AlternateContent xmlns:mc="mc"><mc:Choice Requires="x"><p:pic/></mc:Choice><mc:Fallback>${shape('Only for older ones')}</mc:Fallback></mc:AlternateContent>`),
  ], [2, 1, 3, 4, 5], more));
  expect(text).toBe([
    '(Slides missing in part or in full: 3.)', '',
    'Slide 1: Harbour plan', 'First point', '  Below it', '',
    'Slide 2: Costs', 'Item\tPrice', 'Tray\t35', 'In a group', 'Survey\nBuild', 'Notes: Ask about the quay & the crane.', '',
    'Slide 4 (hidden)', 'Not shown to anybody', '',
    'Slide 5', 'Newer', 'Only for older ones',
  ].join('\n'));
}, 30_000);

test('blank slides and empty text boxes stay out of the note', async () => {
  expect(await read(deck([slide(''), slide(shape('Here')), slide(shape('   '))]))).toBe('Slide 2\nHere');
}, 30_000);

test('a picture alone is named even on the last slide', async () => {
  expect(await read(deck([slide(shape('Here')), slide('<p:pic/>')]))).toBe('(Slides missing in part or in full: 2.)\n\nSlide 1\nHere');
}, 30_000);

test('a blank slide separates two missing ranges', async () => {
  const bytes = deck([slide(shape('Here')), slide(''), slide(frame('<c:chart xmlns:c="c"/>'))], [1, 8, 2, 3, 9]);
  expect(await read(bytes)).toBe('(Slides missing in part or in full: 2, 4-5.)\n\nSlide 1\nHere');
}, 30_000);

test('a missing slide is named in presentation order, including the last one', async () => {
  const bytes = deck([slide(shape('First')), slide(shape('Second'))], [2, 8, 1, 9]);
  expect(await read(bytes)).toBe('(Slides missing in part or in full: 2, 4.)\n\nSlide 1\nSecond\n\nSlide 3\nFirst');
  const parts = deckParts([slide(shape('Here')), slide(shape('Last'))]);
  delete parts['ppt/slides/slide2.xml'];
  expect(await read(packedLast(parts))).toBe('(Slides missing in part or in full: 2.)\n\nSlide 1\nHere');
}, 30_000);

test('the text limit names a partial slide and the slides after it', async () => {
  const full = slide(shape('x'.repeat(RAW_MAX_TEXT - 'Slide 1\n'.length)));
  expect(await read(deck([full]))).toHaveLength(RAW_MAX_TEXT);
  const text = await read(deck([full, slide(shape('Last'))]));
  expect(text).toStartWith('(Slides missing in part or in full: 1-2.)\n\nSlide 1\n');
  expect(text).toHaveLength(RAW_MAX_TEXT);
  expect(await read(deck([full, slide(''), slide(shape('Last'))]))).toStartWith('(Slides missing in part or in full: 1, 3.)');
  const last = await read(deck([slide(shape('Here')), full]));
  expect(last).toStartWith('(Slides missing in part or in full: 2.)');
}, 30_000);

test('a short record names the last slide in Vietnamese', async () => {
  const bytes = deck([slide(shape('Here')), slide(shape('x'.repeat(21_000)))]);
  const result = await fileText('show.pptx', PPTX, bytes, { locale: 'vi', on: false, later: false });
  expect(result.text).toStartWith('(Trang chiếu bị thiếu một phần hoặc toàn bộ nội dung: 2.)\n\nSlide 1\nHere');
}, 30_000);

test('a presentation without words gives no text, and one that is something else is refused', async () => {
  expect(await read(deck([slide('<p:pic/>'), slide('')]))).toBe('');
  const missing = deckParts([slide(shape('Here'))]);
  delete missing['ppt/slides/slide1.xml'];
  const { '_rels/.rels': _, ...rootless } = deckParts([slide(shape('Here'))]);
  for (const bytes of [Buffer.from('not a document'), workbook('A1:A9'), packedLast(missing), packedLast(rootless)]) await expect(read(bytes)).rejects.toMatchObject({ code: 'data_file_invalid' });
}, 30_000);

test('a presentation that unpacks to more than it may, or lies about it, is refused before it is read', async () => {
  const large = Buffer.alloc(70 * 1024 * 1024, 32);
  const parts = { ...deckParts([slide(shape('Here'))]), 'ppt/media/large.xml': large };
  const bomb = packedLast(parts);
  expect(bomb.length).toBeLessThan(200_000);
  await expect(read(bomb)).rejects.toMatchObject({ code: 'data_file_unpacks' });
  await expect(read(packedLast(parts, 100))).rejects.toMatchObject({ code: 'data_file_invalid' });
}, 30_000);

test('a presentation that needs too much memory or never ends stops its reader, and the next one is read', async () => {
  // Within what may be unpacked, but far more once it is opened.
  const wide = slide(shape('<a:p/>'.repeat(9_000_000)));
  const { 'ppt/slides/slide1.xml': _, ...rest } = deckParts([wide]);
  await expect(read(packedLast({ ...rest, 'ppt/slides/slide1.xml': wide }))).rejects.toMatchObject({ code: 'data_file_heavy' });
  // Groups in groups, deeper than any program goes.
  const deep = slide(`${'<p:grpSp>'.repeat(200_000)}${shape('Down here')}${'</p:grpSp>'.repeat(200_000)}`);
  const code = await read(deck([deep])).then(() => 'read', (error) => error.code);
  expect(['data_file_invalid', 'data_file_heavy']).toContain(code);
  expect(await read(deck([slide(shape('Here'))]))).toBe('Slide 1\nHere');
}, 120_000);

test('one slide that is listed many times is read once', async () => {
  const text = await read(deck([slide(shape('Once')), slide(shape('Last'))], [...Array(200_000).fill(1), 2]), { ...READ_LIMITS, ms: 20_000 });
  expect(text).toBe('Slide 1\nOnce\n\nSlide 200001\nLast');
}, 30_000);

test('nothing outside the file is fetched, and its own names for texts are not filled in', async () => {
  const asked: string[] = [];
  const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: (request) => { asked.push(request.url); return new Response('Secret of the server'); } });
  const secret = join(mkdtempSync(join(tmpdir(), 'lumen-slides-')), 'secret.xml');
  writeFileSync(secret, slide(shape('Secret of the disk')));
  try {
    const away = `http://127.0.0.1:${server.port}/`;
    const outside: Link[] = [['rId1', 'notesSlide', `${away}notes.xml`, 'TargetMode="External"'], ['rId2', 'image', `${away}picture.png`, 'TargetMode="External"'], ['rId3', 'notesSlide', `../../../../../..${secret}`], ['rId4', 'notesSlide', `file://${secret}`]];
    const names = `<!DOCTYPE p:sld [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;"><!ENTITY disk SYSTEM "file://${secret}"><!ENTITY far SYSTEM "${away}entity">]>`;
    const text = await read(deck([slide(shape('Before &b;&disk;&far; after')).replace('?>', `?>${names}`)], [1], { 'ppt/slides/_rels/slide1.xml.rels': links(...outside) }));
    expect(text).toStartWith('Slide 1\nBefore ');
    expect(text).toEndWith(' after');
    expect(text).not.toContain('aaaa');
    expect(text).not.toContain('Secret');
    expect(asked).toEqual([]);
  } finally {
    await server.stop(true);
    rmSync(join(secret, '..'), { recursive: true, force: true });
  }
}, 30_000);

test('a connected folder reads presentations, also those an older Lumen passed over, and says what to do with old ones', async () => {
  const { home, cleanup } = temporaryHome();
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'lumen-slides-')));
  const app = openApp(home, { keychain: memoryKeychain(), logsPath: ':memory:' });
  try {
    writeFileSync(join(folder, 'harbour.pptx'), deck([slide(shape('Harbour plan', 'title') + shape('Opens in spring'))]));
    for (const name of ['old.ppt', 'thing.xyz']) writeFileSync(join(folder, name), 'x');
    const [source] = await app.mind.sources.connect([folder]) as [Source];
    // As a version without PowerPoint left them.
    const scan = () => app.mind.sources.scan(new AbortController().signal, () => {});
    await scan();
    const files = () => Object.fromEntries(app.mind.sources.files(source.id, null).map(({ path, state, reason }) => [path, [state, reason]]));
    const expected = { 'harbour.pptx': ['done', null], 'old.ppt': ['skipped', 'data_file_old'], 'thing.xyz': ['skipped', 'data_file_format'] };
    expect(files()).toEqual(expected);
    app.store.deleteRecord(app.mind.sources.files(source.id, 'done')[0]!.recordId!);
    app.db.query("UPDATE mind_files SET state = 'skipped', reason = 'data_file_format', record_id = NULL, text_hash = NULL").run();
    expect(await scan()).toMatchObject({ read: 2 });
    expect(files()).toEqual(expected);
    expect(await scan()).toMatchObject({ read: 0 });
    expect(app.store.listRecords(LIBRARY).records.map(({ data }) => data.text)).toEqual(['Slide 1: Harbour plan\nOpens in spring']);
  } finally {
    app.close();
    cleanup();
    rmSync(folder, { recursive: true, force: true });
  }
}, 60_000);
