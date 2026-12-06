import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from 'vitest';
import { defaultIngestLimits, sniff, type ReaderContext } from '../src';
import { htmlToText, readMsg } from '../src/readers/email';
import {
  collapseEmailWhitespace,
  decodeBasicEntities,
  replaceBreakTags,
  trimTrailingNul,
} from '../src/readers/markup';
import { utf16, writeCfb } from './fixtures/cfb-writer';

const FUZZ_REPEAT = 40;
const LINEAR_REPEAT = 40_000;
const FUZZ_CASE_BUDGET_MS = 100;
const LINEAR_40K_BUDGET_MS = 250;

const utf8 = (value: string) => new TextEncoder().encode(value);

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

function msgContext(bytes: Uint8Array): ReaderContext {
  return {
    fileId: 'file-email-redos',
    name: 'mail.msg',
    detected: sniff(bytes, 'mail.msg'),
    limits: defaultIngestLimits,
  };
}

test('linear break-tag and whitespace scanners are byte-identical to prior htmlToText behavior', () => {
  const cases: readonly [string, string][] = [
    [
      '<html><style>p { color: red }</style><p>Hello&nbsp;<b>world</b></p>' +
        '<br/>Tom &amp; Jerry<SCRIPT>alert(1)</Script><div>Line</div>' +
        '<li>one</li><li>two</li>',
      'Hello world \n\nTom & Jerry Line\n one\n two',
    ],
    ['a<br>b<BR />c\n \n\n  d', 'a\nb\nc\n\n d'],
    ['a<br\t\n />b<br<br>c</H3>d</h9>e</h10>f', 'a\nb f'],
    ['a<br\t\n />b<br<br>c</H3>d</h9>e', 'a\nb<br\nc\nd\ne'],
    ['<a title="<br>">ok</a>', 'ok'],
    ['a\t\t  b\n \t\n\u00a0\nc\n\rd', 'a b\n\nc\n\rd'],
    ['  \n\n  hello\t\tworld  \n \n ', 'hello world'],
    [
      '&amp;lt;script&amp;gt; &amp;amp; &amp;quot; &amp;#39;',
      '&lt;script&gt; &amp; &quot; &#39;',
    ],
    ['&lt;b&gt; &quot;q&quot; &#39;s&#39; &nbsp;', '<b> "q" \'s\''],
  ];

  for (const [input, expected] of cases) {
    expect(htmlToText(input), input).toBe(expected);
  }

  expect(replaceBreakTags('x<br\t/>y</DIV>z</TR>w</LI>v</p>u')).toBe(
    'x\ny\nz\nw\nv\nu'
  );
  expect(collapseEmailWhitespace('  a\t  b\n \n\u00a0\n c  ')).toBe(
    'a b\n\n c'
  );
  expect(trimTrailingNul('abc\u0000\u0000')).toBe('abc');
  expect(trimTrailingNul('abc\u0000x')).toBe('abc\u0000x');
});

test('repeated-unit ReDoS fuzz at N=40 stays fast for every email reader site', () => {
  const siteCases: readonly {
    site: string;
    run: (sample: string) => string;
    samples: readonly string[];
  }[] = [
    {
      site: 'trimTrailingNul',
      run: trimTrailingNul,
      samples: [
        `${'\u0000'.repeat(FUZZ_REPEAT)}x`,
        '\u0000'.repeat(FUZZ_REPEAT),
        `${'a\u0000'.repeat(FUZZ_REPEAT)}x`,
        `${'\u0000\u0000'.repeat(FUZZ_REPEAT)}x`,
      ],
    },
    {
      site: 'replaceBreakTags',
      run: (sample) => htmlToText(sample),
      samples: [
        '<br'.repeat(FUZZ_REPEAT),
        `${'<br '.repeat(FUZZ_REPEAT)}x`,
        `${'<br/'.repeat(FUZZ_REPEAT)}x`,
        `${'<br\t'.repeat(FUZZ_REPEAT)}x`,
        `${'</p'.repeat(FUZZ_REPEAT)}x`,
        `${'</div'.repeat(FUZZ_REPEAT)}x`,
        `<br${' '.repeat(FUZZ_REPEAT)}x`,
        `${'<br<br>'.repeat(FUZZ_REPEAT)}x`,
      ],
    },
    {
      site: 'collapseEmailWhitespace',
      run: (sample) => htmlToText(sample),
      samples: [
        `\n${' \n'.repeat(FUZZ_REPEAT)}`,
        `\n${' \n'.repeat(FUZZ_REPEAT)}x`,
        `\n${'\t\n'.repeat(FUZZ_REPEAT)}x`,
        `\n${' \t\n'.repeat(FUZZ_REPEAT)}x`,
        `\n${'\u00a0\n'.repeat(FUZZ_REPEAT)}x`,
        `\n${' '.repeat(FUZZ_REPEAT)}x`,
        `${' \t'.repeat(FUZZ_REPEAT)}x`,
      ],
    },
    {
      site: 'htmlToText-entities-and-tags',
      run: (sample) => htmlToText(sample),
      samples: [
        '&amp;lt;'.repeat(FUZZ_REPEAT),
        '&amp;amp;'.repeat(FUZZ_REPEAT),
        '<script'.repeat(FUZZ_REPEAT),
        '<style'.repeat(FUZZ_REPEAT),
        '<'.repeat(FUZZ_REPEAT),
      ],
    },
  ];

  for (const { site, run, samples } of siteCases) {
    let worstMs = 0;
    for (const sample of samples) {
      const { ms } = timed(() => run(sample));
      expect(ms, `${site} N=${FUZZ_REPEAT}`).toBeLessThan(FUZZ_CASE_BUDGET_MS);
      worstMs = Math.max(worstMs, ms);
    }
    expect(worstMs, `${site} worst N=${FUZZ_REPEAT}`).toBeLessThan(
      FUZZ_CASE_BUDGET_MS
    );
  }
});

test('all email reader sites stay linear at N=40000 including .msg NUL stripping', async () => {
  const nulRun = `${'\u0000'.repeat(LINEAR_REPEAT)}x`;
  const nulDirect = timed(() => trimTrailingNul(nulRun));
  expect(nulDirect.ms, 'trimTrailingNul N=40000').toBeLessThan(
    LINEAR_40K_BUDGET_MS
  );
  expect(nulDirect.value).toBe(nulRun);

  const msg = writeCfb({
    '__substg1.0_0037001F': utf16('Alert\u0000\u0000'),
    '__substg1.0_0E04001E': utf8(`To${nulRun}`),
    '__substg1.0_1000001F': utf16(`Body${nulRun}`),
  });
  const msgResult = await timedAsync(() => readMsg(msg, msgContext(msg)));
  expect(msgResult.ms, 'readMsg N=40000 NUL run').toBeLessThan(
    LINEAR_40K_BUDGET_MS * 2
  );
  expect(msgResult.value.pages[0]?.text ?? '').toContain('Subject: Alert\n');

  const breakRun = '<br'.repeat(LINEAR_REPEAT);
  const breakTimed = timed(() => htmlToText(breakRun));
  expect(breakTimed.ms, '<br N=40000').toBeLessThan(LINEAR_40K_BUDGET_MS);
  expect(breakTimed.value).toBe(breakRun);

  const breakSpaceRun = `<br${' '.repeat(LINEAR_REPEAT)}x`;
  const breakSpaceTimed = timed(() => htmlToText(breakSpaceRun));
  expect(breakSpaceTimed.ms, '<br + spaces N=40000').toBeLessThan(
    LINEAR_40K_BUDGET_MS
  );

  const blankLinesRun = `a\n${' \n'.repeat(LINEAR_REPEAT)}b`;
  const blankLinesTimed = timed(() => htmlToText(blankLinesRun));
  expect(blankLinesTimed.ms, '\\n + " \\n"*40000').toBeLessThan(
    LINEAR_40K_BUDGET_MS
  );
  expect(blankLinesTimed.value).toBe('a\n\nb');

  const horizontalRun = `a${' \t'.repeat(LINEAR_REPEAT)}b`;
  const horizontalTimed = timed(() => htmlToText(horizontalRun));
  expect(horizontalTimed.ms, '" \\t"*40000').toBeLessThan(LINEAR_40K_BUDGET_MS);
  expect(horizontalTimed.value).toBe('a b');

  const scriptRun = '<script'.repeat(LINEAR_REPEAT);
  const scriptTimed = timed(() => htmlToText(scriptRun));
  expect(scriptTimed.ms, '<script*40000').toBeLessThan(LINEAR_40K_BUDGET_MS);

  const entityRun = '&amp;lt;'.repeat(LINEAR_REPEAT);
  const entityTimed = timed(() => decodeBasicEntities(entityRun));
  expect(entityTimed.ms, '&amp;lt;*40000').toBeLessThan(LINEAR_40K_BUDGET_MS);
  expect(entityTimed.value).toBe('&lt;'.repeat(LINEAR_REPEAT));
});

test('email.ts htmlToText and msgString keep backtracking regexes and double-unescaping out of source', () => {
  const emailSource = readFileSync(
    resolve(__dirname, '../src/readers/email.ts'),
    'utf8'
  );
  const markupSource = readFileSync(
    resolve(__dirname, '../src/readers/markup.ts'),
    'utf8'
  );

  const htmlToTextMatch = emailSource.match(
    /export function htmlToText\([\s\S]*?\n\}/
  );
  expect(htmlToTextMatch).not.toBeNull();
  const htmlToTextBody = htmlToTextMatch?.[0] ?? '';
  expect(htmlToTextBody).not.toContain('.replace(');

  const msgStringMatch = emailSource.match(/function msgString\([\s\S]*?\n\}/);
  expect(msgStringMatch).not.toBeNull();
  const msgStringBody = msgStringMatch?.[0] ?? '';
  expect(msgStringBody).not.toContain('.replace(');

  const forbiddenPatterns = [
    /\\u0000\+\$/,
    /\\n\\s\*\\n\+/,
    /\\n\(\?:[^)]*\\n\)\+/,
    /<br\\s\*\\\/\?>/,
    /<\\\/\(\?:?p\|div/,
    /<\[\^>\]\+>/,
    /<\(script\|style\)/,
    /\.replace\(\s*\/&amp;\/g/,
  ];
  for (const source of [emailSource, markupSource]) {
    for (const pattern of forbiddenPatterns) {
      expect(source, pattern.source).not.toMatch(pattern);
    }
  }
});
