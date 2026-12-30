import {
  calendarDescriptionText,
  getCalendarEventTone,
  parseCalendarEvent,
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
