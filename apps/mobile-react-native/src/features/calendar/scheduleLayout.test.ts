import {
  buildUnifiedTimelineAxis,
  calculateAllDayLayout,
  calculateDayEventLayout,
  calculateUnifiedDayEventLayout,
  createStandardDayHours,
} from './scheduleLayout';
import type { CalendarAllDayEntry, CalendarDayColumn } from './types';

function makeSpringForwardHours() {
  const slots = [];
  let offset = 0;
  for (let h = 0; h < 24; h += 1) {
    if (h === 2) continue;
    slots.push({
      key: `dst-sf-${h}`,
      label: `${String(h).padStart(2, '0')}:00`,
      startMinuteOffset: offset,
      durationMinutes: 60,
      isDstTransition: h === 3,
    });
    offset += 60;
  }
  return slots;
}

function makeFallBackHours() {
  const slots = [];
  let offset = 0;
  for (let h = 0; h < 24; h += 1) {
    slots.push({
      key: `dst-fb-${h}`,
      label: `${String(h).padStart(2, '0')}:00`,
      startMinuteOffset: offset,
      durationMinutes: 60,
    });
    offset += 60;
    if (h === 1) {
      slots.push({
        key: 'dst-fb-1-repeat',
        label: '01:00',
        startMinuteOffset: offset,
        durationMinutes: 60,
        isDstTransition: true,
      });
      offset += 60;
    }
  }
  return slots;
}

describe('calendar scheduleLayout', () => {
  test('places overlapping events side by side with equal column widths', () => {
    const positioned = calculateDayEventLayout([
      { id: 'a', startMinutes: 540, endMinutes: 600 },
      { id: 'b', startMinutes: 570, endMinutes: 630 },
      { id: 'c', startMinutes: 580, endMinutes: 610 },
    ]);

    expect(positioned).toHaveLength(3);
    for (const item of positioned) {
      expect(item.totalColumns).toBe(3);
    }
    const cols = positioned.map((item) => item.column).sort((a, b) => a - b);
    expect(cols).toEqual([0, 1, 2]);
  });

  test('retains midnight zero-duration events and lays out same-minute point events side by side', () => {
    const positioned = calculateDayEventLayout([
      { id: 'midnight', startMinutes: 0, endMinutes: 0 },
      { id: 'pt-1', startMinutes: 540, endMinutes: 540 },
      { id: 'pt-2', startMinutes: 540, endMinutes: 600 },
    ]);

    expect(positioned.map((p) => p.event.id)).toContain('midnight');
    const pt1 = positioned.find((p) => p.event.id === 'pt-1');
    const pt2 = positioned.find((p) => p.event.id === 'pt-2');
    expect(pt1).toBeDefined();
    expect(pt2).toBeDefined();
    expect(pt1?.totalColumns).toBe(2);
    expect(pt2?.totalColumns).toBe(2);
    expect(pt1?.column).not.toBe(pt2?.column);
    expect(pt1?.height).toBeGreaterThan(0);
  });

  test('clips and positions accurately on 23-hour spring-forward and 25-hour fall-back DST days', () => {
    const springForward = calculateDayEventLayout(
      [{ id: 'late', startMinutes: 1320, endMinutes: 1410 }],
      { dayDurationMinutes: 1380, hourHeight: 60 }
    );
    expect(springForward).toHaveLength(1);
    expect(springForward[0]?.clippedEndMinutes).toBe(1380);
    expect(springForward[0]?.endsAfterDay).toBe(true);
    expect(springForward[0]?.height).toBe(60);

    const fallBack = calculateDayEventLayout(
      [{ id: 'extra-hour', startMinutes: 1440, endMinutes: 1500 }],
      { dayDurationMinutes: 1500, hourHeight: 60 }
    );
    expect(fallBack).toHaveLength(1);
    expect(fallBack[0]?.top).toBe(1440);
    expect(fallBack[0]?.height).toBe(60);
  });

  test('aligns 23h spring-forward and 24h days onto one unified wall-clock Y-axis', () => {
    const days: CalendarDayColumn[] = [
      {
        dateKey: '2026-03-08',
        weekdayLabel: 'Sun',
        dayNumber: '8',
        fullDateLabel: 'Sunday, Mar 8',
        dayDurationMinutes: 1380,
        hours: makeSpringForwardHours(),
        timedEvents: [
          {
            id: 'sun-9am',
            title: 'Standup',
            dateLabel: 'Mar 8',
            timeRangeLabel: '09:00 – 10:00',
            startMinutes: 480,
            endMinutes: 540,
          },
          {
            id: 'sun-before-gap',
            title: 'Before DST',
            dateLabel: 'Mar 8',
            timeRangeLabel: '01:00 – 01:59',
            startMinutes: 60,
            endMinutes: 120,
          },
          {
            id: 'sun-after-gap',
            title: 'After DST',
            dateLabel: 'Mar 8',
            timeRangeLabel: '03:00 – 04:00',
            startMinutes: 120,
            endMinutes: 180,
          },
        ],
      },
      {
        dateKey: '2026-03-09',
        weekdayLabel: 'Mon',
        dayNumber: '9',
        fullDateLabel: 'Monday, Mar 9',
        dayDurationMinutes: 1440,
        hours: createStandardDayHours(),
        timedEvents: [
          {
            id: 'mon-9am',
            title: 'Mon Standup',
            dateLabel: 'Mar 9',
            timeRangeLabel: '09:00 – 10:00',
            startMinutes: 540,
            endMinutes: 600,
          },
        ],
      },
    ];

    const axis = buildUnifiedTimelineAxis(days);
    const gutter09 = axis.gutterSlots.find((slot) => slot.label === '09:00');
    expect(axis.totalAxisMinutes).toBe(1440);
    expect(gutter09?.axisStartMinute).toBe(540);
    expect(
      axis.dayMappings[0]?.missingAxisSlots.map((slot) => slot.label)
    ).toEqual(['02:00']);
    expect(axis.dayMappings[1]?.missingAxisSlots).toEqual([]);

    const [sunDay, monDay] = days;
    const [sunMapping, monMapping] = axis.dayMappings;
    expect(sunDay).toBeDefined();
    expect(monDay).toBeDefined();
    expect(sunMapping).toBeDefined();
    expect(monMapping).toBeDefined();
    if (!sunDay || !monDay || !sunMapping || !monMapping) return;

    const sunLayout = calculateUnifiedDayEventLayout(
      sunDay.timedEvents,
      sunMapping,
      axis.totalAxisMinutes,
      { hourHeight: 60 }
    );
    const monLayout = calculateUnifiedDayEventLayout(
      monDay.timedEvents,
      monMapping,
      axis.totalAxisMinutes,
      { hourHeight: 60 }
    );

    const sun9 = sunLayout.find((item) => item.event.id === 'sun-9am');
    const mon9 = monLayout.find((item) => item.event.id === 'mon-9am');
    const beforeGap = sunLayout.find(
      (item) => item.event.id === 'sun-before-gap'
    );
    const afterGap = sunLayout.find(
      (item) => item.event.id === 'sun-after-gap'
    );

    expect(sun9?.top).toBe(540);
    expect(mon9?.top).toBe(540);
    expect(beforeGap?.top).toBe(60);
    expect(beforeGap?.height).toBe(60);
    expect(afterGap?.top).toBe(180);
    expect(afterGap?.height).toBe(60);
  });

  test('aligns 25h fall-back and 24h days onto one unified wall-clock Y-axis', () => {
    const days: CalendarDayColumn[] = [
      {
        dateKey: '2026-11-01',
        weekdayLabel: 'Sun',
        dayNumber: '1',
        fullDateLabel: 'Sunday, Nov 1',
        dayDurationMinutes: 1500,
        hours: makeFallBackHours(),
        timedEvents: [
          {
            id: 'sun-9am',
            title: 'Sun 9am',
            dateLabel: 'Nov 1',
            timeRangeLabel: '09:00 – 10:00',
            startMinutes: 600,
            endMinutes: 660,
          },
        ],
      },
      {
        dateKey: '2026-11-02',
        weekdayLabel: 'Mon',
        dayNumber: '2',
        fullDateLabel: 'Monday, Nov 2',
        dayDurationMinutes: 1440,
        hours: createStandardDayHours(),
        timedEvents: [
          {
            id: 'mon-9am',
            title: 'Mon 9am',
            dateLabel: 'Nov 2',
            timeRangeLabel: '09:00 – 10:00',
            startMinutes: 540,
            endMinutes: 600,
          },
        ],
      },
    ];

    const axis = buildUnifiedTimelineAxis(days);
    const gutter09 = axis.gutterSlots.find((slot) => slot.label === '09:00');
    expect(axis.totalAxisMinutes).toBe(1500);
    expect(gutter09?.axisStartMinute).toBe(600);
    expect(
      axis.dayMappings[1]?.missingAxisSlots.map((slot) => slot.label)
    ).toEqual(['01:00']);

    const [sunDay, monDay] = days;
    const [sunMapping, monMapping] = axis.dayMappings;
    expect(sunDay).toBeDefined();
    expect(monDay).toBeDefined();
    expect(sunMapping).toBeDefined();
    expect(monMapping).toBeDefined();
    if (!sunDay || !monDay || !sunMapping || !monMapping) return;

    const sunLayout = calculateUnifiedDayEventLayout(
      sunDay.timedEvents,
      sunMapping,
      axis.totalAxisMinutes,
      { hourHeight: 60 }
    );
    const monLayout = calculateUnifiedDayEventLayout(
      monDay.timedEvents,
      monMapping,
      axis.totalAxisMinutes,
      { hourHeight: 60 }
    );

    expect(sunLayout[0]?.top).toBe(600);
    expect(monLayout[0]?.top).toBe(600);
  });

  test('packs multi-day all-day spans into minimal rows longest-first', () => {
    const makeEntry = (
      id: string,
      startDayIndex: number,
      endDayIndex: number
    ): CalendarAllDayEntry => ({
      startDayIndex,
      endDayIndex,
      event: {
        id,
        title: id,
        dateLabel: 'Dec 25',
        timeRangeLabel: 'All day',
        durationLabel: 'All day',
        isAllDay: true,
      },
    });

    const packed = calculateAllDayLayout(7, [
      makeEntry('short', 0, 0),
      makeEntry('week-long', 0, 4),
      makeEntry('right-side', 5, 6),
    ]);

    expect(packed.rowCount).toBe(2);
    const weekLong = packed.spans.find((s) => s.entry.event.id === 'week-long');
    const rightSide = packed.spans.find(
      (s) => s.entry.event.id === 'right-side'
    );
    const short = packed.spans.find((s) => s.entry.event.id === 'short');
    expect(weekLong?.row).toBe(0);
    expect(rightSide?.row).toBe(0);
    expect(short?.row).toBe(1);
  });

  test('merges consecutive single-day all-day events with the same normalized title and tone', () => {
    const makeSingleDay = (
      id: string,
      dayIndex: number,
      title: string,
      tone: 'teal' | 'blue' | 'orange' = 'teal',
      continuesAfter?: boolean
    ): CalendarAllDayEntry => ({
      startDayIndex: dayIndex,
      endDayIndex: dayIndex,
      continuesAfter,
      event: {
        id,
        title,
        dateLabel: `Dec ${25 + dayIndex}`,
        timeRangeLabel: 'All day',
        isAllDay: true,
        tone,
      },
    });

    const packed = calculateAllDayLayout(7, [
      makeSingleDay('hol-1', 0, '  Holiday ', 'teal'),
      makeSingleDay('hol-2', 1, 'holiday', 'teal'),
      makeSingleDay('hol-3', 2, 'HOLIDAY', 'teal'),
      makeSingleDay('hol-gap', 4, 'Holiday', 'teal'),
      makeSingleDay('hol-other-color', 3, 'Holiday', 'orange'),
      makeSingleDay('dup-same-day', 0, 'Holiday', 'teal'),
      makeSingleDay('clipped-multiday', 5, 'Summit', 'blue', true),
      makeSingleDay('next-single', 6, 'Summit', 'blue'),
    ]);

    const mergedHoliday = packed.spans.find(
      (s) => s.isMerged && s.entry.event.id === 'hol-1'
    );
    expect(mergedHoliday).toBeDefined();
    expect(mergedHoliday?.entry.startDayIndex).toBe(0);
    expect(mergedHoliday?.entry.endDayIndex).toBe(2);
    expect(mergedHoliday?.spanColumns).toBe(3);
    expect(mergedHoliday?.mergedEventIds).toEqual(['hol-1', 'hol-2', 'hol-3']);
    expect(mergedHoliday?.mergedEvents?.map((e) => e.id)).toEqual([
      'hol-1',
      'hol-2',
      'hol-3',
    ]);

    // Gap day and different-tone day stay separate.
    const gapHoliday = packed.spans.find((s) => s.entry.event.id === 'hol-gap');
    expect(gapHoliday?.spanColumns).toBe(1);
    const otherColor = packed.spans.find(
      (s) => s.entry.event.id === 'hol-other-color'
    );
    expect(otherColor?.spanColumns).toBe(1);

    // Same-day duplicate stays a separate span rather than being dropped.
    const sameDayDup = packed.spans.find(
      (s) => s.entry.event.id === 'dup-same-day'
    );
    expect(sameDayDup?.spanColumns).toBe(1);

    // Multi-day event clipped to one visible column does not merge with a single-day event.
    const clipped = packed.spans.find(
      (s) => s.entry.event.id === 'clipped-multiday'
    );
    expect(clipped?.spanColumns).toBe(1);
    expect(clipped?.isMerged).toBeUndefined();
  });

  test('createStandardDayHours builds 24 hourly slots', () => {
    const hours = createStandardDayHours();
    expect(hours).toHaveLength(24);
    expect(hours[0]?.label).toBe('00:00');
    expect(hours[23]?.label).toBe('23:00');
  });
});
