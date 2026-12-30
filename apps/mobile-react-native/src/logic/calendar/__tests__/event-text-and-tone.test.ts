import {
  calendarDescriptionText,
  getCalendarEventTone,
  MAX_DESCRIPTION_LENGTH,
  parseCalendarEvent,
  plainTextOf,
} from '..';

const row = (extra: object = {}) => ({
  id: 'e-1',
  title: 'Lunch',
  start_at: '2026-12-10T08:00:00Z',
  end_at: '2026-12-10T09:00:00Z',
  ...extra,
});
const stored = 'QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVphYmNkZWZn';

test('text that is still encrypted never leaves the parser', () => {
  for (const extra of [
    { title: 'short', is_encrypted: true },
    { title: 'Lunch', description: stored, is_encrypted: false },
  ]) {
    expect(parseCalendarEvent(row(extra))).toMatchObject({
      title: null,
      description: null,
      location: null,
      textUnreadable: true,
    });
  }
  expect(
    parseCalendarEvent(row({ title: 'A long but ordinary title for an event' }))
      .textUnreadable
  ).toBeUndefined();
});

test('colors follow the event, then what Google says, then the calendar', () => {
  const tone = (extra: object) =>
    getCalendarEventTone(parseCalendarEvent(row(extra)));
  const google = (value: object) => ({
    scheduling_metadata: { google_color: { version: 1, ...value } },
  });
  expect(tone({})).toBe('blue');
  expect(tone({ color: 'DEEP_ORANGE' })).toBe('orange');
  expect(tone({ _calendarColor: '#0b8043' })).toBe('green');
  expect(tone({ color: '#808080' })).toBe('gray');
  expect(
    tone({
      color: 'BLUE',
      _calendarColor: '#d50000',
      ...google({ inherited: true, background: '#0b8043' }),
    })
  ).toBe('red');
  expect(
    tone({
      color: 'BLUE',
      _calendarColor: '#d50000',
      ...google({ inherited: false, background: '#0b8043' }),
    })
  ).toBe('green');
});

test('a description written as HTML becomes readable text', () => {
  expect(
    calendarDescriptionText(
      '<style>p{}</style><p>Hi &amp; welcome</p><ul><li>One</li><li>Two</li></ul><a href="https://example.test/a">Join</a><br>Bye'
    )
  ).toBe('Hi & welcome\n- One\n- Two\n\nJoin (https://example.test/a)\nBye');
  expect(calendarDescriptionText('1 < 2 and 3 > 2')).toBe('1 < 2 and 3 > 2');
});

test.each([
  ['<p>One</p><p>  </p>\n\n<p>Two </p>', 'One\n\nTwo'],
  ['<b>&#65;&#x42;&NBSP;C</b> &unknown; & &#0;', 'AB C &unknown; & &#0;'],
  ['&amp; stays without a tag ', '&amp; stays without a tag'],
  ['<SCRIPT>a</b></script >x<br />y<BR>z', 'x\ny\nz'],
  [
    "<a class=x HREF = 'https://e.test/?a>b'><i>Go</i><br>on</a>",
    'Goon (https://e.test/?a>b)',
  ],
  ['<a href="https://e.test/">https://e.test/</a>', 'https://e.test/'],
  ['<a href="https://e.test/"> <img src="x"></a>', 'https://e.test/'],
  ['<a href="mailto:a@e.test">Write</a>', 'Write'],
  ['<a name="top">Top</a>, <a href="https://e.test/">open', 'Top, open'],
  ['<b>1 < 2</b> <3', '1 < 2 <3'],
  [
    '<a href="https://e.test/"><!-- x -->I <3 it</a>',
    'I <3 it (https://e.test/)',
  ],
])('%j reads as %j', (source, text) => {
  expect(plainTextOf(source)).toBe(text);
});

test('a longer description than the server stores ends with a mark', () => {
  const full = 'x'.repeat(MAX_DESCRIPTION_LENGTH);
  expect(calendarDescriptionText(full)).toBe(full);
  expect(calendarDescriptionText(`${full}y`)).toBe(`${full}…`);

  // Nothing of an incomplete element, and no half character.
  const start = `<b>${'x'.repeat(MAX_DESCRIPTION_LENGTH - 10)}</b>`;
  const kept = `${'x'.repeat(MAX_DESCRIPTION_LENGTH - 10)}…`;
  expect(calendarDescriptionText(`${start}<a href="x">y</a>`)).toBe(kept);
  expect(calendarDescriptionText(`${full.slice(1)}😀`)).toBe(
    `${full.slice(1)}…`
  );
});

const repeat = (part: string, length: number) =>
  part.repeat(Math.ceil(length / part.length));

test.each<[string, string, string | null]>([
  // The parts of unfinished elements stay as they were written.
  ['<b></b>', '<a href="', null],
  ['<b></b>', '<a href=', null],
  ['<b></b>', '<', null],
  ['<b></b>', '</', null],
  ['<b></b>', '&', null],
  ['<b></b>', '&#', null],
  ['<b></b>', '&amp', null],
  ['<b></b>', '<script>', ''],
  ['<b></b>', '<script></b>', ''],
  ['<b></b>', '<a href="x">', ''],
  ['<b></b>', ' ', ''],
  ['<b></b>', ' \n', ''],
  ['<b></b>', '\n', ''],
  ['<a href="x">', '</a ', null],
  ['<script>', '</script ', null],
])(
  'after %j, many %j are read in line with their length',
  (start, part, text) => {
    const read = (length: number) => {
      const source = `${start}x${repeat(part, length)}`;
      let best = Number.POSITIVE_INFINITY;
      let result = '';
      for (let run = 0; run < 3; run += 1) {
        const begin = performance.now();
        result = plainTextOf(source);
        best = Math.min(best, performance.now() - begin);
      }
      expect(result).toBe(`x${text ?? repeat(part, length).trim()}`);
      return best;
    };
    // Ten times the length takes about ten times as long, and a hundred times
    // as long for a reader that starts over at each part.
    expect(read(300_000)).toBeLessThan(40 * read(30_000) + 200);
  }
);
