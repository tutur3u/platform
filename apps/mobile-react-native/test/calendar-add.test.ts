import type { SentAdd } from '../src/data/kept-adds';
import { calendarAddOf } from '../src/state/calendar-add-controller';
import {
  newDraft,
  parseTime,
  requestOf,
  timeProblemOf,
  withStart,
} from '../src/state/calendar-draft';
import { makeWallDateTime } from '../src/logic/calendar';
import { accessTo, CalendarServer } from './calendar-server';
import { type FakeResponse, json } from './fakes';

const ZONE = 'Asia/Ho_Chi_Minh';
const day = { year: 2027, month: 1, day: 4 };
const work = {
  connectionId: 'c-1',
  name: 'Work',
  accountEmail: 'me@example.test',
  color: null,
};
const home = { ...work, connectionId: 'c-2', name: 'Home' };

/** An open form with a title, and the answers the server gives in turn. */
async function openForm(calendars: object[] = [work]) {
  const server = new CalendarServer();
  server.googleCalendars = calendars;
  const answers: (FakeResponse | 'none' | 'normal')[] = [];
  server.rule = ({ part, method }) => {
    if (part !== 'google-events' || method !== 'POST') return null;
    const next = answers.shift() ?? 'normal';
    if (next === 'none') throw new Error('connection lost');
    return next === 'normal' ? null : next;
  };
  const stop = new AbortController();
  const ended = jest.fn();
  const add = calendarAddOf(accessTo(server, stop.signal, ended), 'mine');
  await add.show();
  add.openForm(day, ZONE);
  const form = () => add.getSnapshot().form;
  const type = (title: string) => {
    const draft = form()?.draft;
    if (draft) add.change({ ...draft, title });
  };
  type('Review');
  const sent = () =>
    server.requests
      .filter(({ method }) => method === 'POST')
      .map(({ body }) => body);
  return { server, answers, add, form, type, sent, stop, ended };
}

const refusal = (code: string, status = 409) =>
  json({ code, error: 'text' }, status);

test('a saved event leaves the form and names the account that was used', async () => {
  const { add, form, sent, server } = await openForm();
  await add.save();
  expect(sent()).toEqual([
    {
      requestId: expect.stringMatching(/^id-\d+$/u),
      connectionId: 'c-1',
      title: 'Review',
      description: '',
      location: '',
      start_at: '2027-01-04T02:00:00.000Z',
      end_at: '2027-01-04T03:00:00.000Z',
    },
  ]);
  expect(form()).toBeNull();
  expect(add.getSnapshot().notice).toEqual({
    kind: 'added',
    accountEmail: 'me@example.test',
  });
  // The month of the event is read again.
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(server.asked('events')).not.toHaveLength(0);
});

test.each<[string, FakeResponse | 'none']>([
  ['no answer', 'none'],
  ['NOT_CONFIRMED', refusal('NOT_CONFIRMED', 503)],
  ['STILL_SAVING', refusal('STILL_SAVING')],
  ['an unknown code', refusal('SOMETHING_NEW')],
  ['another status', json({}, 500)],
  ['a page instead of an answer', { status: 200, body: '<html>' }],
  ['a page that refuses', { status: 403, body: '<html>' }],
  ['an answer without the event', json({ event: null })],
])(
  '%s is not confirmed, and is never sent again by itself',
  async (_name, answer) => {
    const { add, form, answers, sent } = await openForm();
    answers.push(answer);
    await add.save();
    expect(form()).toMatchObject({ saving: false, draft: { title: 'Review' } });
    expect(form()?.unconfirmed).not.toBeNull();
    expect(sent()).toHaveLength(1);

    // Saving is over for this request; only trying again sends it, unchanged.
    await add.save();
    expect(sent()).toHaveLength(1);
    await add.tryAgain();
    expect(sent()).toHaveLength(2);
    expect(sent()[1]).toEqual(sent()[0]);
    expect(form()).toBeNull();
    expect(add.getSnapshot().notice?.kind).toBe('added');
  }
);

test.each<[string, FakeResponse]>([
  ['an answer', json({}, 404)],
  ['a page', { status: 404, body: '<html>' }],
])('a 404 with %s adds nothing and keeps the text', async (_name, answer) => {
  const { add, form, answers, sent, server } = await openForm();
  answers.push(answer);
  await add.save();
  expect(form()).toMatchObject({
    problem: 'notOffered',
    unconfirmed: null,
    draft: { title: 'Review' },
  });
  // Saving once more is a new request.
  await add.save();
  expect(sent()[1]?.requestId).not.toBe(sent()[0]?.requestId);
  expect(server.events).toHaveLength(1);
});

test('a server that does not offer adding is asked again after a new start', async () => {
  const server = new CalendarServer();
  let now = Date.parse('2026-12-30T03:00:00Z');
  const clock = jest.spyOn(Date, 'now').mockImplementation(() => now);
  try {
    const add = calendarAddOf(accessTo(server), 'mine');
    const asking = add.show();
    // Not known yet.
    expect(add.getSnapshot()).toMatchObject({
      calendars: null,
      notOffered: false,
    });
    await asking;
    expect(add.getSnapshot()).toMatchObject({
      calendars: null,
      notOffered: true,
      calendarsFailure: null,
      notice: null,
    });
    now += 60 * 60_000;
    await add.show();
    // Not on pull to refresh either.
    await add.show(true);
    expect(server.asked('google-events')).toHaveLength(1);

    server.googleCalendars = [work];
    // A new start and a sign-in both come with a new access.
    const later = calendarAddOf(accessTo(server), 'mine');
    await later.show();
    expect(later.getSnapshot().calendars).toHaveLength(1);
  } finally {
    clock.mockRestore();
  }
});

test('a lost answer and a new try leave one event', async () => {
  const { add, answers, server, sent } = await openForm();
  // It is saved, but the answer never arrives.
  server.rule = (request) => {
    if (request.method !== 'POST' || answers.shift() !== 'none') return null;
    server.rule = () => null;
    void server.fetch(request.url.href, {
      method: 'POST',
      body: JSON.stringify(request.body),
    });
    throw new Error('connection lost');
  };
  answers.push('none');
  await add.save();
  await add.tryAgain();
  expect(sent().length).toBeGreaterThan(1);
  expect(server.events).toHaveLength(1);
});

test.each([
  refusal('CALENDAR_UNAVAILABLE'),
  refusal('GOOGLE_REFUSED', 422),
  refusal('INVALID_REQUEST', 400),
  json({}, 403),
  json({}, 404),
  json({}, 429),
])('a later refusal does not settle an unclear request', async (answer) => {
  const { add, form, answers, sent } = await openForm();
  answers.push('none', answer);
  await add.save();
  const before = form()?.unconfirmed as SentAdd;
  await add.tryAgain();
  expect(form()?.unconfirmed).toEqual(before);
  await add.tryAgain();
  expect(sent()[2]).toEqual(sent()[0]);
  expect(add.getSnapshot().notice?.kind).toBe('added');
});

test('an event that was deleted since is not added again', async () => {
  const { add, form, answers, sent } = await openForm();
  answers.push('none', refusal('EVENT_DELETED'));
  await add.save();
  await add.tryAgain();
  expect(form()).toBeNull();
  expect(add.getSnapshot().notice).toEqual({ kind: 'deleted' });
  expect(sent()).toHaveLength(2);
});

test.each([
  ['INVALID_REQUEST', 400, 'invalid'],
  ['EVENT_TEXT_TOO_LONG', 409, 'tooLong'],
  ['GOOGLE_REFUSED', 422, 'googleRefused'],
  ['ID_USED', 409, 'idUsed'],
])(
  '%s keeps the text, and saving again is a new request',
  async (code, status, problem) => {
    const { add, form, answers, sent } = await openForm();
    answers.push(refusal(code, status));
    await add.save();
    expect(form()).toMatchObject({
      problem,
      unconfirmed: null,
      draft: { title: 'Review' },
    });
    await add.save();
    const [first, second] = sent();
    expect(second?.requestId).not.toBe(first?.requestId);
  }
);

test('a calendar that is gone is chosen again by the person', async () => {
  const { add, form, answers, server } = await openForm();
  answers.push(refusal('CALENDAR_UNAVAILABLE'));
  server.googleCalendars = [home];
  await add.save();
  expect(add.getSnapshot().calendars).toMatchObject([{ connectionId: 'c-2' }]);
  // Another account is never chosen in its place.
  expect(form()).toMatchObject({
    problem: 'calendarGone',
    draft: { connectionId: null, title: 'Review' },
  });
});

test('nothing is sent without a calendar, a title or a valid time', async () => {
  const { add, form, type, sent } = await openForm([work, home]);
  expect(form()?.draft.connectionId).toBeNull();
  await add.save();
  const draft = form()?.draft;
  if (!draft) throw new Error('no form');
  add.change({ ...draft, connectionId: 'c-2' });
  type('   ');
  await add.save();
  type('Review');
  add.change({ ...draft, connectionId: 'c-2', end: draft.start });
  await add.save();
  expect(sent()).toHaveLength(0);
});

test('an unconfirmed event survives closing, and changing it makes a new one', async () => {
  const { add, form, type, answers, sent } = await openForm();
  answers.push('none');
  await add.save();
  add.closeForm();
  expect(add.getSnapshot().open).toBe(false);
  add.openForm({ ...day, day: 9 }, ZONE);
  type('Ignored');
  expect(form()?.draft).toMatchObject({ title: 'Review', start: { day: 4 } });

  add.changeUnconfirmed();
  type('Other');
  await add.save();
  expect(sent()[1]).toMatchObject({ title: 'Other' });
  expect(sent()[1]?.requestId).not.toBe(sent()[0]?.requestId);
});

test('an unconfirmed event can be discarded', async () => {
  const { add, form, answers } = await openForm();
  answers.push('none');
  await add.save();
  add.discard();
  expect(form()).toBeNull();
});

test('a server without the route offers nothing', async () => {
  const server = new CalendarServer();
  const add = calendarAddOf(accessTo(server), 'mine');
  await add.show();
  expect(add.getSnapshot()).toMatchObject({
    calendars: null,
    calendarsFailure: null,
  });
  add.openForm(day, ZONE);
  expect(add.getSnapshot().form).toBeNull();
});

test('nothing is sent or changed once the account is left', async () => {
  const { add, sent, stop } = await openForm();
  stop.abort();
  await add.save();
  expect(sent()).toHaveLength(0);
});

test('an ended session is reported, and the event stays not confirmed', async () => {
  const { add, form, answers, ended } = await openForm();
  answers.push(json({}, 401));
  await add.save();
  expect(ended).toHaveBeenCalledTimes(1);
  expect(form()?.unconfirmed).not.toBeNull();
});

describe('the draft', () => {
  const at = (zone: string, now: string) => newDraft(day, new Date(now), zone);
  const morning = at(ZONE, '2026-12-30T03:00:00Z');

  test('starts in the morning, or with the next hour today', () => {
    expect(morning).toMatchObject({ start: { hour: 9 }, end: { hour: 10 } });
    expect(at(ZONE, '2027-01-04T03:20:00Z')).toMatchObject({
      start: { day: 4, hour: 11, minute: 0 },
      end: { day: 4, hour: 12 },
    });
    // The next hour can be tomorrow's first.
    expect(at(ZONE, '2027-01-04T16:30:00Z')).toMatchObject({
      start: { day: 5, hour: 0 },
      end: { day: 5, hour: 1 },
    });
  });

  test('keeps its length when the start moves, also over midnight', () => {
    const late = withStart(morning, makeWallDateTime(2027, 1, 31, 23, 30));
    expect(late.end).toMatchObject({ month: 2, day: 1, hour: 0, minute: 30 });
    expect(timeProblemOf(late)).toBeNull();
  });

  test('names times that cannot be saved', () => {
    const { start } = morning;
    expect(timeProblemOf({ ...morning, end: start })).toBe('endBeforeStart');
    expect(
      timeProblemOf({ ...morning, end: makeWallDateTime(2027, 2, 4, 9) })
    ).toBeNull();
    expect(
      timeProblemOf({ ...morning, end: makeWallDateTime(2027, 2, 4, 9, 1) })
    ).toBe('tooLong');
    // New York skips 02:00 to 03:00 on 14 March 2027.
    const york = { ...morning, timeZone: 'America/New_York' };
    const skipped = makeWallDateTime(2027, 3, 14, 2, 30);
    const after = makeWallDateTime(2027, 3, 14, 4);
    expect(timeProblemOf({ ...york, start: skipped, end: after })).toBe(
      'startSkipped'
    );
    expect(requestOf({ ...york, start: skipped, end: after }, 'id')).toBeNull();
  });

  test('reads a time however it is typed', () => {
    for (const text of ['9:30', '09.30', '0930', ' 9h30 ']) {
      expect(parseTime(text)).toEqual({ hour: 9, minute: 30 });
    }
    expect(parseTime('14')).toEqual({ hour: 14, minute: 0 });
    for (const text of ['', '24:00', '9:60', '9:3', 'noon']) {
      expect(parseTime(text)).toBeNull();
    }
  });
});
