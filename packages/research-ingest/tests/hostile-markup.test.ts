import { zip } from '@tuturuuu/research-generator';
import { expect, test } from 'vitest';
import { defaultIngestLimits, sniff, type ReaderContext } from '../src';
import { htmlToText, readMsg } from '../src/readers/email';
import { dropRawTextElements, stripTags } from '../src/readers/markup';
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

test('dropRawTextElements enforces a tag-name boundary for script and style', () => {
  expect(
    dropRawTextElements(
      '<scripture>keep script</scripture><script>drop()</script>'
    )
  ).toBe('<scripture>keep script</scripture> ');
  expect(
    htmlToText('<scripture>keep script</scripture><script>drop()</script>')
  ).toBe('keep script');

  expect(
    dropRawTextElements('<styles>keep style</styles><style>body{}</style>')
  ).toBe('<styles>keep style</styles> ');
  expect(htmlToText('<styles>keep style</styles><style>body{}</style>')).toBe(
    'keep style'
  );

  expect(dropRawTextElements('a<script>drop()</script>b')).toBe('a b');
  expect(dropRawTextElements('a<SCRIPT >drop()</SCRIPT>b')).toBe('a b');
  expect(dropRawTextElements('a<script\ntype="module">drop()</script>b')).toBe(
    'a b'
  );
  expect(dropRawTextElements('a<script/>drop()</script>b')).toBe('a b');
  expect(dropRawTextElements('a<style\t>body{}</style>b')).toBe('a b');
  expect(dropRawTextElements('a<STYLE/>body{}</style>b')).toBe('a b');

  // F7: \r and \f tag-name boundaries on both openers and closers.
  expect(dropRawTextElements('a<script\r>drop()</script>b')).toBe('a b');
  expect(dropRawTextElements('a<style\f>body{}</style>b')).toBe('a b');
  expect(dropRawTextElements('a<script>drop()</script\r>b')).toBe('a b');
  expect(dropRawTextElements('a<style>body{}</style\f>b')).toBe('a b');

  // F3: ASCII-only case folding on closers — long s (\u017f) must not close.
  expect(
    dropRawTextElements('a<script>SECRET</\u017fcript>HIDDEN</script>b')
  ).toBe('a b');
  expect(htmlToText('a<script>SECRET</\u017fcript>HIDDEN</script>b')).toBe(
    'a b'
  );
  expect(
    dropRawTextElements('a<style>SECRET</\u017ftyle>HIDDEN</style>b')
  ).toBe('a b');
  expect(htmlToText('a<style>SECRET</\u017ftyle>HIDDEN</style>b')).toBe('a b');

  // F4: accept whitespace/slash boundary before '>' on closers without leaking body or dropping visible text.
  expect(dropRawTextElements('a<script>SECRET</script >b')).toBe('a b');
  expect(htmlToText('a<script>SECRET</script >b')).toBe('a b');
  expect(dropRawTextElements('a<script>SECRET</script\t>b')).toBe('a b');
  expect(htmlToText('a<script>SECRET</script\t>b')).toBe('a b');
  expect(dropRawTextElements('a<script>SECRET</script/>b')).toBe('a b');
  expect(
    dropRawTextElements('a<script>SECRET</script >VISIBLE<script>x</script>b')
  ).toBe('a VISIBLE b');
  expect(
    htmlToText('a<script>SECRET</script >VISIBLE<script>x</script>b')
  ).toBe('a VISIBLE b');
  expect(
    dropRawTextElements('a<style>SECRET</style\t>VISIBLE<style>x</style>b')
  ).toBe('a VISIBLE b');
  expect(dropRawTextElements('a<script>SECRET</scriptx>HIDDEN</script>b')).toBe(
    'a b'
  );
});

test('dropRawTextElements exhausted set keeps repeated unclosed openers linear', () => {
  const unclosedScripts = timed(() =>
    dropRawTextElements('<script>'.repeat(50_000))
  );
  expect(unclosedScripts.ms).toBeLessThan(250);
  expect(unclosedScripts.value.length).toBe(50_000 * '<script>'.length);

  const unclosedStyles = timed(() =>
    dropRawTextElements('<style>'.repeat(50_000))
  );
  expect(unclosedStyles.ms).toBeLessThan(250);
  expect(unclosedStyles.value.length).toBe(50_000 * '<style>'.length);
});

test('dropRawTextElements repeated-unit ReDoS fuzz at N=40 stays linear', () => {
  const units = [
    '<script',
    '<script ',
    '<script\n',
    '<script/',
    '<script/>',
    '<script>',
    '<scripture',
    '<scripture>',
    '<style',
    '<styles',
    '<style ',
    '<style/',
    ' ',
    '\t\n',
    '/',
  ] as const;
  const separators = ['', ' ', '\n', '/'] as const;
  const tails = ['', 'x', '/', '\n', '</scripture>', '</script>'] as const;
  const repeatCount = 40;
  const caseBudgetMs = 200;

  let worstMs = 0;
  let totalCases = 0;

  for (const unit of units) {
    for (const separator of separators) {
      const body = Array.from({ length: repeatCount }, () => unit).join(
        separator
      );
      for (const tail of tails) {
        const sample = `${body}${tail}`;
        const raw = timed(() => dropRawTextElements(sample));
        const textOut = timed(() => htmlToText(sample));
        expect(
          raw.ms,
          `raw(${JSON.stringify(unit)}, ${JSON.stringify(separator)}, ${JSON.stringify(tail)})`
        ).toBeLessThan(caseBudgetMs);
        expect(
          textOut.ms,
          `htmlToText(${JSON.stringify(unit)}, ${JSON.stringify(separator)}, ${JSON.stringify(tail)})`
        ).toBeLessThan(caseBudgetMs);
        const stripped = stripTags(raw.value);
        expect(stripTags(stripped)).toBe(stripped);
        worstMs = Math.max(worstMs, raw.ms, textOut.ms);
        totalCases += 1;
      }
    }
  }

  expect(totalCases).toBe(units.length * separators.length * tails.length);
  expect(worstMs).toBeLessThan(caseBudgetMs);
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
