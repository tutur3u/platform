import { act, fireEvent, screen, within } from '@testing-library/react-native';
import { ParentController } from '../src/state/parent-controller';
import { BackHandler } from 'react-native';
import { FormatError } from '../src/data/models';
import { parseReport, parseReports, scoreChange } from '../src/data/reports';
import { supportedLanguages, translator } from '../src/l10n/strings';
import { formatPeriod, weekdayLetters } from '../src/ui/format';
import { NOTICES_PATH, NOTICES_READ_PATH } from '../src/data/parent-api';
import {
  apiFor,
  childA,
  childB,
  childPath,
  dailyId,
  dailyJson,
  FakeAuth,
  FakeBackend,
  json,
  lessonJson,
  noticeIds,
  noticesJson,
  olderDailyId,
  parent,
  recordsJson,
  renderApp,
  reportId,
  reportJson,
  reportPath,
  reportsJson,
  reportsPath,
  status,
  twoChildren,
} from './fakes';

const open = async () =>
  fireEvent.press(await screen.findByTestId(`report-${reportId}`));
const start = (backend = twoChildren()) =>
  renderApp({ auth: new FakeAuth(parent), backend });

describe('report data', () => {
  test('parses the contract example', () => {
    const { report } = parseReport(reportJson(childA));
    expect(report.records?.lessons[1]).toEqual({
      date: '2025-12-10',
      title: null,
      summary: null,
      status: 'ABSENT',
      feedback: null,
      homework: [],
      homeworkCompleted: true,
    });
    expect(report.records?.lessons[0]?.homework[1]).toEqual({
      title: 'Spelling list',
      description: null,
      completed: false,
      score: null,
      maxScore: null,
    });
    expect(parseReport(reportJson(childA, {}, null)).report.records).toBeNull();
  });

  test.each([
    ['an impossible day', { periodStart: '2025-13-01' }],
    ['a negative count', { attendance: { present: -1, late: 0, absent: 0 } }],
    ['records that are missing', { records: undefined }],
    [
      'an unknown status',
      {
        records: {
          ...recordsJson(),
          lessons: [lessonJson({ status: 'EXCUSED' })],
        },
      },
    ],
    [
      'a list that is missing',
      { records: { ...recordsJson(), lessons: undefined } },
    ],
    [
      'homework that is neither done nor undone',
      {
        records: {
          ...recordsJson(),
          lessons: [lessonJson({ homework: [{ title: 'x', completed: 1 }] })],
        },
      },
    ],
  ])('rejects %s', (_name, change) => {
    const data = reportJson(childA);
    Object.assign(data.report, change);
    expect(() => parseReport(data)).toThrow(FormatError);
  });

  test('a score is compared only within its class and with numbers', () => {
    const { reports } = parseReports(reportsJson(childA));
    const [latest, older] = reports;
    if (!latest || !older) throw new Error('missing fixture');
    expect(scoreChange(reports, latest)?.by).toBe(5);
    expect(scoreChange(reports, older)).toBeNull();
    const other = { ...older, className: 'Speaking' };
    expect(scoreChange([latest, other], latest)).toBeNull();
    expect(scoreChange([latest, { ...older, score: 'B+' }], latest)).toBeNull();
  });

  test('months and weekdays never shift with the time zone', () => {
    expect(formatPeriod('2025-12-01', '2025-12-31', 'en')).toBe(
      'December 2025'
    );
    expect(formatPeriod('2025-12-01', '2025-12-31', 'vi')).toMatch(/^Tháng 12/);
    expect(formatPeriod('2025-12-01', '2025-12-30', 'en')).toBe(
      'Dec 1 – Dec 30, 2025'
    );
    expect(formatPeriod('2025-12-01', '2025-12-31', 'vi', 'inline')).toBe(
      'tháng 12'
    );
    expect(weekdayLetters('vi')).toEqual([
      'T2',
      'T3',
      'T4',
      'T5',
      'T6',
      'T7',
      'CN',
    ]);
  });

  test('a report for a different child or with another ID is refused', async () => {
    const backend = new FakeBackend({
      [reportPath(childA)]: () => json(reportJson(childB)),
    });
    await expect(
      apiFor(backend).report(childA, reportId)
    ).rejects.toMatchObject({ failure: 'malformed' });
    backend.routes[reportPath(childA)] = () =>
      json(reportJson(childA, { id: childB }));
    await expect(
      apiFor(backend).report(childA, reportId)
    ).rejects.toMatchObject({ failure: 'malformed' });
  });
});

describe('Report tab', () => {
  test('a month opens with every record, and Back returns to the list', async () => {
    await start();
    expect(
      await screen.findByText('Reading · 2 of 3 classes')
    ).toBeOnTheScreen();
    expect(screen.getByTestId('scoreTrend').props.accessibilityLabel).toBe(
      'Overall score by month. Nov: 80, Dec: 85'
    );
    await open();
    expect(await screen.findByText('December report')).toBeOnTheScreen();
    for (const text of [
      'Up 5 from Nov',
      'Reads with confidence.',
      'Keep practising aloud.',
      'Present: 1',
      'Late: 1',
      'Absent: 1',
      'Mid-term',
      'Careful with spelling.',
      'Unit 3 · Animals',
      'Homework: 1 of 2 done',
    ]) {
      expect(screen.getByText(text)).toBeOnTheScreen();
    }
    expect(
      screen.getByLabelText(
        'Dec 17, Late, Unit 3 · Animals, Homework: 1 of 2 done'
      )
    ).toBeOnTheScreen();
    // What a lesson holds is on its own page.
    expect(screen.queryByText('Workbook page 12')).toBeNull();
    const days = within(screen.getByTestId('lessonCalendar')).getAllByText(
      /^\d+$/,
      { includeHiddenElements: true }
    );
    expect(days).toHaveLength(31);
    await fireEvent.press(screen.getByTestId('closePage'));
    expect(screen.getByText('November 2025')).toBeOnTheScreen();
    expect(screen.queryByText('Mid-term')).toBeNull();
  });

  test('the device Back goes one step at a time, then leaves the app', async () => {
    const handlers = new Set<
      Parameters<typeof BackHandler.addEventListener>[1]
    >();
    const listen = jest
      .spyOn(BackHandler, 'addEventListener')
      .mockImplementation((_, handler) => {
        handlers.add(handler);
        return { remove: () => handlers.delete(handler) };
      });
    const pressBack = () =>
      [...handlers].reverse().some((handle) => handle({} as never));
    try {
      await start();
      await open();
      await fireEvent.press(await screen.findByTestId('lesson-0'));
      await fireEvent.press(screen.getByTestId('homework-0'));
      for (const next of [
        'lessonScreen',
        'reportScreen',
        `report-${reportId}`,
      ]) {
        let handled = false;
        await act(async () => {
          handled = pressBack();
        });
        expect(handled).toBe(true);
        expect(screen.getByTestId(next)).toBeOnTheScreen();
      }
      expect(pressBack()).toBe(false);
    } finally {
      listen.mockRestore();
    }
  });

  test('a report without class records says so', async () => {
    const backend = twoChildren();
    backend.routes[reportPath(childA)] = () =>
      json(reportJson(childA, { attendance: null }, null));
    await start(backend);
    await open();
    expect(await screen.findByText(/has no class details/)).toBeOnTheScreen();
    expect(screen.getByText('Keep practising aloud.')).toBeOnTheScreen();
    expect(screen.queryByText('Attendance')).toBeNull();
  });

  test('marks that were not shared leave no empty section', async () => {
    const backend = twoChildren();
    backend.routes[reportPath(childA)] = () =>
      json(reportJson(childA, {}, { ...recordsJson(), marks: null }));
    await start(backend);
    await open();
    await screen.findByText('December report');
    expect(screen.queryByText('Tests and marks')).toBeNull();
    expect(screen.getByText('Lessons')).toBeOnTheScreen();
  });

  test('a lesson opens from the list and shows its homework', async () => {
    await start();
    await open();
    await fireEvent.press(await screen.findByTestId('lesson-0'));
    for (const text of [
      'Wednesday, December 17',
      'Read a story about a farm.',
      'Asked good questions.',
      '1 of 2 done',
      'Not done',
    ]) {
      expect(screen.getByText(text)).toBeOnTheScreen();
    }
    expect(
      screen.getByLabelText('Workbook page 12, Done, Mark: 8/10')
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('homework-0'));
    expect(screen.getByText('Exercises 1 to 4.')).toBeOnTheScreen();
    expect(screen.getByText('8/10')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('closePage'));
    // Homework that is not marked says nothing about marks.
    await fireEvent.press(screen.getByTestId('homework-1'));
    expect(screen.getByText('Not done')).toBeOnTheScreen();
    expect(screen.queryByText('Mark')).toBeNull();
  });

  test('a class day in the calendar opens its lesson', async () => {
    await start();
    await open();
    const day = await screen.findByTestId('day-2025-12-10');
    expect(day.props.accessibilityLabel).toBe('Dec 10, Absent, Lesson');
    await fireEvent.press(day);
    expect(screen.getByTestId('lessonScreen')).toBeOnTheScreen();
    // No items were listed, but the teacher ticked the homework.
    for (const text of [
      'No summary was written for this lesson.',
      'No feedback was written for this lesson.',
      'Done',
    ]) {
      expect(screen.getByText(text)).toBeOnTheScreen();
    }
  });

  test('homework that awaits a mark says so', async () => {
    const backend = twoChildren();
    const lessons = [
      lessonJson({
        homework: [
          {
            title: 'Essay',
            description: null,
            completed: null,
            score: null,
            maxScore: '10',
          },
        ],
      }),
    ];
    backend.routes[reportPath(childA)] = () =>
      json(reportJson(childA, {}, { lessons, marks: null }));
    await start(backend);
    await open();
    await fireEvent.press(await screen.findByTestId('lesson-0'));
    await fireEvent.press(screen.getByLabelText('Essay, Not checked yet'));
    expect(screen.getByText('Not marked yet')).toBeOnTheScreen();
  });

  test('a withdrawn report is explained and the child stays', async () => {
    const backend = twoChildren();
    backend.routes[reportPath(childA)] = () => status(404);
    await start(backend);
    await open();
    expect(await screen.findByText(/no longer shared/)).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('closePage'));
    expect(screen.getByText('Sam')).toBeOnTheScreen();
  });

  test('a failed list leaves the other tabs and recovers', async () => {
    const backend = twoChildren();
    const success = backend.routes[reportsPath(childA)];
    if (!success) throw new Error('missing route');
    backend.routes[reportsPath(childA)] = () => status(503);
    await start(backend);
    expect(await screen.findByText(/unavailable right now/)).toBeOnTheScreen();
    expect(screen.getByText('Sam')).toBeOnTheScreen();
    backend.routes[reportsPath(childA)] = success;
    await fireEvent.press(screen.getByText('Try again'));
    expect(await screen.findByText('December 2025')).toBeOnTheScreen();
  });

  test('a refresh keeps the open report and reads it again', async () => {
    const backend = twoChildren();
    const { session } = await start(backend);
    await open();
    await screen.findByText('Mid-term');
    backend.routes[reportPath(childA)] = () =>
      json(reportJson(childA, { feedback: 'Edited comment.' }));
    await act(async () => session.getSnapshot().controller?.refresh());
    expect(await screen.findByText('Edited comment.')).toBeOnTheScreen();
    expect(screen.queryByText('Keep practising aloud.')).toBeNull();
  });

  test('a refresh keeps the open homework, or steps back once it is gone', async () => {
    const backend = twoChildren();
    const { session } = await start(backend);
    const refresh = () =>
      act(async () => session.getSnapshot().controller?.refresh());
    await open();
    await fireEvent.press(await screen.findByTestId('lesson-0'));
    await fireEvent.press(screen.getByTestId('homework-0'));
    const records = recordsJson();
    records.lessons.unshift(lessonJson({ date: '2025-12-24', title: 'New' }));
    backend.routes[reportPath(childA)] = () =>
      json(reportJson(childA, {}, records));
    await refresh();
    expect(await screen.findByTestId('homeworkScreen')).toBeOnTheScreen();
    expect(screen.getByText('Workbook page 12')).toBeOnTheScreen();
    const lesson = records.lessons[1];
    if (lesson) lesson.homework = [];
    await refresh();
    expect(await screen.findByTestId('lessonScreen')).toBeOnTheScreen();
    expect(screen.getByText('Unit 3 · Animals')).toBeOnTheScreen();
    records.lessons = [];
    await refresh();
    expect(await screen.findByTestId('reportScreen')).toBeOnTheScreen();
  });

  test.each(supportedLanguages)(
    'long text renders whole and as plain text in %s',
    async (language) => {
      const t = translator(language);
      const summary = Array(6).fill('Em đọc lưu loát.').join('\n\n');
      const backend = twoChildren();
      backend.routes[reportPath(childA)] = () =>
        json(reportJson(childA, { summary, feedback: '<b>Good</b>' }));
      await renderApp({ auth: new FakeAuth(parent), backend, language });
      await open();
      const body = await screen.findByText(summary);
      expect(body.props.numberOfLines).toBeUndefined();
      expect(screen.getByText('<b>Good</b>')).toBeOnTheScreen();
      expect(screen.getByText(t('attendance'))).toBeOnTheScreen();
    }
  );
});

describe('daily reports', () => {
  const showDaily = async () =>
    fireEvent.press(await screen.findByTestId('reports-daily'));
  const withDaily = (daily: object[] | undefined) => () =>
    json({ ...reportsJson(childA), daily });

  test('a late report list cannot restore a revoked child', async () => {
    const backend = twoChildren();
    const api = apiFor(backend);
    const controller = new ParentController(api, async () => {});
    await controller.refresh();
    const old = controller.getSnapshot().daily?.[0];
    if (!old) throw new Error('missing fixture');
    controller.openDaily(old);
    const prior = await api.reports(childA);
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    jest.spyOn(api, 'reports').mockImplementationOnce(async () => {
      await held;
      return prior;
    });
    backend.routes[childPath(childA)] = () => status(404);
    const refresh = controller.refresh();
    expect(controller.getSnapshot().openedDaily).toBeNull();
    await new Promise<void>((resolve) => {
      const unsubscribe = controller.subscribe(() => {
        if (controller.getSnapshot().detailStatus === 'failed') {
          unsubscribe();
          resolve();
        }
      });
    });
    release();
    await refresh;
    controller.openDaily(old);
    expect(controller.getSnapshot()).toMatchObject({
      selectedChildId: null,
      daily: [],
      reports: [],
      openedDaily: null,
    });
  });

  test('a stale daily row cannot reopen after switching children', async () => {
    const controller = new ParentController(
      apiFor(twoChildren()),
      async () => {}
    );
    await controller.refresh();
    const old = controller.getSnapshot().daily?.[0];
    if (!old) throw new Error('missing fixture');
    await controller.selectChild(childB);
    controller.openDaily(old);
    expect(controller.getSnapshot().openedDaily).toBeNull();
  });

  test('the switch shows one list at a time', async () => {
    await start();
    expect(await screen.findByText('December 2025')).toBeOnTheScreen();
    expect(screen.queryByTestId('dailyList')).toBeNull();
    await showDaily();
    expect(screen.queryByText('December 2025')).toBeNull();
    expect(
      screen.getByLabelText(
        'Wed, Dec 17, Reading, Unit 3 · Animals, Homework done'
      )
    ).toBeOnTheScreen();
    expect(
      screen.getByLabelText('Wed, Dec 10, Reading, Homework not done')
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('reports-monthly'));
    expect(screen.getByText('December 2025')).toBeOnTheScreen();
  });

  test('a day opens in full and Back returns to the daily list', async () => {
    await start();
    await showDaily();
    await fireEvent.press(screen.getByTestId(`daily-${dailyId}`));
    for (const text of [
      'Reading · Wednesday, December 17',
      'Read a story about a farm.',
      'Asked good questions.',
      '9/10',
    ]) {
      expect(screen.getByText(text)).toBeOnTheScreen();
    }
    await fireEvent.press(screen.getByTestId('homework-0'));
    expect(screen.getByText('Exercises 1 to 4.')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('closePage'));
    expect(screen.getByTestId('lessonScreen')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('closePage'));
    expect(screen.getByTestId('dailyList')).toBeOnTheScreen();
  });

  test('a refresh shows the newer copy, and closes a withdrawn day', async () => {
    const backend = twoChildren();
    const { session } = await start(backend);
    const refresh = () =>
      act(async () => session.getSnapshot().controller?.refresh());
    await showDaily();
    await fireEvent.press(screen.getByTestId(`daily-${dailyId}`));
    backend.routes[reportsPath(childA)] = withDaily([
      dailyJson({ feedback: 'Edited note.' }),
    ]);
    await refresh();
    expect(await screen.findByText('Edited note.')).toBeOnTheScreen();
    backend.routes[reportsPath(childA)] = withDaily([]);
    await refresh();
    expect(await screen.findByText('No daily reports yet')).toBeOnTheScreen();
  });

  test('days that could not be read leave the monthly reports', async () => {
    const backend = twoChildren();
    backend.routes[reportsPath(childA)] = withDaily(undefined);
    await start(backend);
    expect(await screen.findByText('December 2025')).toBeOnTheScreen();
    await showDaily();
    expect(screen.getByText(/unavailable right now/)).toBeOnTheScreen();
    backend.routes[reportsPath(childA)] = withDaily([dailyJson()]);
    await fireEvent.press(screen.getByText('Try again'));
    expect(await screen.findByTestId(`daily-${dailyId}`)).toBeOnTheScreen();
  });

  test('a notice opens its day', async () => {
    const backend = twoChildren();
    const [, report] = noticesJson().notices;
    backend.routes[NOTICES_PATH] = () =>
      json({
        notices: [
          { ...report, kind: 'daily', itemId: olderDailyId, title: null },
        ],
      });
    backend.routes[NOTICES_READ_PATH] = () => json({ ok: true });
    await start(backend);
    await fireEvent(
      await screen.findByTestId('bottom-navigation-bar-content'),
      'layout',
      { nativeEvent: { layout: { width: 390, height: 80 } } }
    );
    await fireEvent.press(screen.getByTestId('tab-notifications'));
    expect(screen.getByText('New daily report')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId(`notice-${noticeIds.report}`));
    expect(
      await screen.findByText('Reading · Wednesday, December 10')
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('closePage'));
    expect(screen.getByTestId('dailyList')).toBeOnTheScreen();
  });
});
