import {
  calculateDayEventLayout,
  type TimedLayoutInput,
} from './dayEventLayout';

function ev(
  id: string,
  startMinutes: number,
  endMinutes: number
): TimedLayoutInput {
  return { id, startMinutes, endMinutes };
}

describe('calculateDayEventLayout', () => {
  test('places two overlapping events into two side-by-side columns with longer event first', () => {
    const layout = calculateDayEventLayout(
      [ev('short', 540, 570), ev('long', 540, 660)],
      { hourHeight: 60 }
    );

    expect(layout).toHaveLength(2);
    expect(layout[0]).toMatchObject({
      event: { id: 'long' },
      column: 0,
      totalColumns: 2,
      top: 540,
      height: 120,
    });
    expect(layout[1]).toMatchObject({
      event: { id: 'short' },
      column: 1,
      totalColumns: 2,
      top: 540,
      height: 30,
    });
  });

  test('places three mutually overlapping events into three columns', () => {
    const layout = calculateDayEventLayout(
      [ev('a', 600, 720), ev('b', 615, 690), ev('c', 630, 700)],
      { hourHeight: 60 }
    );

    expect(layout.map((i) => [i.event.id, i.column, i.totalColumns])).toEqual([
      ['a', 0, 3],
      ['b', 1, 3],
      ['c', 2, 3],
    ]);
  });

  test('reuses column for transitive overlap without expanding column count unnecessarily', () => {
    const layout = calculateDayEventLayout(
      [ev('a', 600, 660), ev('b', 630, 720), ev('c', 660, 720)],
      { hourHeight: 60 }
    );

    expect(layout.map((i) => [i.event.id, i.column, i.totalColumns])).toEqual([
      ['a', 0, 2],
      ['b', 1, 2],
      ['c', 0, 2],
    ]);
  });

  test('keeps touching events in separate single-column groups', () => {
    const layout = calculateDayEventLayout(
      [ev('first', 540, 600), ev('second', 600, 660)],
      { hourHeight: 60 }
    );

    expect(
      layout.map((i) => [i.event.id, i.column, i.totalColumns, i.top, i.height])
    ).toEqual([
      ['first', 0, 1, 540, 60],
      ['second', 0, 1, 600, 60],
    ]);
  });

  test('clips events crossing midnight at the start and end of the shown day', () => {
    const layout = calculateDayEventLayout(
      [
        ev('from-yesterday', -90, 60),
        ev('into-tomorrow', 1380, 1530),
        ev('outside-before', -120, 0),
        ev('outside-after', 1440, 1500),
      ],
      { hourHeight: 60 }
    );

    expect(layout).toHaveLength(2);
    expect(layout[0]).toMatchObject({
      event: { id: 'from-yesterday' },
      clippedStartMinutes: 0,
      clippedEndMinutes: 60,
      startsBeforeDay: true,
      endsAfterDay: false,
      top: 0,
      height: 60,
    });
    expect(layout[1]).toMatchObject({
      event: { id: 'into-tomorrow' },
      clippedStartMinutes: 1380,
      clippedEndMinutes: 1440,
      startsBeforeDay: false,
      endsAfterDay: true,
      top: 1380,
      height: 60,
    });
  });

  test('expands very short events to readable minimum height but stops before the next event', () => {
    const standalone = calculateDayEventLayout([ev('tiny', 540, 545)], {
      hourHeight: 60,
      minimumHeight: 22,
    });
    expect(standalone[0]).toMatchObject({
      clippedStartMinutes: 540,
      clippedEndMinutes: 545,
      paintEndMinutes: 562,
      top: 540,
      height: 22,
    });

    const followedImmediately = calculateDayEventLayout(
      [ev('tiny', 540, 545), ev('next', 550, 600)],
      { hourHeight: 60, minimumHeight: 22 }
    );
    expect(followedImmediately[0]).toMatchObject({
      event: { id: 'tiny' },
      paintEndMinutes: 550,
      height: 10,
      column: 0,
      totalColumns: 1,
    });
    expect(followedImmediately[1]).toMatchObject({
      event: { id: 'next' },
      top: 550,
      height: 50,
      column: 0,
      totalColumns: 1,
    });
  });

  test('keeps 00:00-00:00 zero-duration events and lays out simultaneous zero-duration events with readable height', () => {
    const midnight = calculateDayEventLayout([ev('zero-midnight', 0, 0)], {
      hourHeight: 60,
      minimumHeight: 22,
    });
    expect(midnight).toHaveLength(1);
    expect(midnight[0]).toMatchObject({
      event: { id: 'zero-midnight' },
      top: 0,
      height: 22,
      column: 0,
      totalColumns: 1,
    });

    const simultaneous = calculateDayEventLayout(
      [ev('point-a', 540, 540), ev('point-b', 540, 540)],
      { hourHeight: 60, minimumHeight: 22 }
    );
    expect(simultaneous).toHaveLength(2);
    expect(simultaneous[0]?.totalColumns).toBe(2);
    expect(simultaneous[1]?.totalColumns).toBe(2);
    expect(simultaneous[0]?.height).toBeGreaterThanOrEqual(22);
    expect(simultaneous[1]?.height).toBeGreaterThanOrEqual(22);
  });
});
