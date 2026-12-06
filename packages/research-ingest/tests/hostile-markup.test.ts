import { zip } from '@tuturuuu/research-generator';
import { expect, test } from 'vitest';
import { defaultIngestLimits, sniff, type ReaderContext } from '../src';
import { htmlToText, readMsg } from '../src/readers/email';
import { readOfficeOpenXml } from '../src/readers/office';
import { utf16, writeCfb } from './fixtures/cfb-writer';

const text = (value: string) => new TextEncoder().encode(value);

// Each hostile input below takes seconds under a backtracking regex; a
// linear scanner finishes in milliseconds.
const LINEAR_BUDGET_MS = 1_500;

function timed<T>(run: () => T): { value: T; ms: number } {
  const start = performance.now();
  const value = run();
  return { value, ms: performance.now() - start };
}

async function timedAsync<T>(
  run: () => Promise<T>
): Promise<{ value: T; ms: number }> {
  const start = performance.now();
  const value = await run();
  return { value, ms: performance.now() - start };
}

function context(name: string, bytes: Uint8Array): ReaderContext {
  return {
    fileId: 'file-1',
    name,
    detected: sniff(bytes, name),
    limits: defaultIngestLimits,
  };
}

test('HTML bodies keep their text, breaks and decoded entities', () => {
  expect(
    htmlToText(
      '<html><style>p { color: red }</style><p>Hello&nbsp;<b>world</b></p>' +
        '<br/>Tom &amp; Jerry<SCRIPT>alert(1)</Script><div>Line</div>' +
        '<li>one</li><li>two</li>'
    )
  ).toBe('Hello world \n\nTom & Jerry Line\n one\n two');
  expect(htmlToText('a<br>b<BR />c\n \n\n  d')).toBe('a\nb\nc\n\n d');
  expect(htmlToText('1 < 2 <> 3')).toBe('1 3');
  expect(htmlToText('1 <> 2 < 3')).toBe('1 <> 2 < 3');
});

test('HTML entities decode once, so an escaped entity stays escaped', () => {
  expect(htmlToText('&amp;lt;b&amp;gt; &amp;amp; &amp;quot;')).toBe(
    '&lt;b&gt; &amp; &quot;'
  );
  expect(htmlToText('&lt;b&gt; &quot;q&quot; &#39;s&#39;')).toBe(`<b> "q" 's'`);
});

test('HTML bodies with unclosed raw-text elements or tags stay linear', () => {
  const unclosedScripts = timed(() => htmlToText('<script'.repeat(40_000)));
  expect(unclosedScripts.ms).toBeLessThan(LINEAR_BUDGET_MS);
  expect(unclosedScripts.value.length).toBeGreaterThan(0);

  const unclosedTags = timed(() => htmlToText(`x${'<'.repeat(150_000)}`));
  expect(unclosedTags.ms).toBeLessThan(LINEAR_BUDGET_MS);
  expect(unclosedTags.value).toBe(`x${'<'.repeat(150_000)}`);
});

test('Outlook .msg strings drop trailing NULs in linear time', async () => {
  const run = 120_000;
  const msg = writeCfb({
    '__substg1.0_0037001F': utf16(`Status\u0000\u0000\u0000`),
    '__substg1.0_0E04001E': text(`Desk${'\u0000'.repeat(run)}x`),
    '__substg1.0_1000001F': utf16(`Body${'\u0000'.repeat(run)}x`),
  });
  const { value, ms } = await timedAsync(() =>
    readMsg(msg, context('mail.msg', msg))
  );
  expect(ms).toBeLessThan(LINEAR_BUDGET_MS);
  const page = value.pages[0]?.text ?? '';
  expect(page).toContain('Subject: Status\n');
  expect(page).not.toContain('Status\u0000');
});

test('docx and OpenDocument text with stray "<" runs extracts in linear time', async () => {
  const run = '<'.repeat(150_000);
  const docx = zip({
    '[Content_Types].xml': text('<Types/>'),
    'word/document.xml': text(
      `<w:document><w:body><w:p><w:r><w:t>a${run}</w:t></w:r></w:p>` +
        '<w:p><w:r><w:t>b<w:x>c</w:t></w:r></w:p></w:body></w:document>'
    ),
  });
  const odt = zip({
    mimetype: text('application/vnd.oasis.opendocument.text'),
    'content.xml': text(
      `<office:text><text:p>a${run}</text:p>` +
        '<text:p>b<text:span>c</text:span>&amp;lt;</text:p></office:text>'
    ),
  });
  for (const [name, bytes] of [
    ['doc.docx', docx],
    ['doc.odt', odt],
  ] as const) {
    const { value, ms } = await timedAsync(() =>
      readOfficeOpenXml(bytes, context(name, bytes))
    );
    expect(ms, name).toBeLessThan(LINEAR_BUDGET_MS);
    const page = value.pages.map((entry) => entry.text).join('\n');
    expect(page, name).toContain(`a${run}`);
    expect(page, name).toContain('bc');
  }
});
