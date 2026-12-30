import type { HueSwatch, SorbetHueName, Theme } from '../../ui';
import type { CalendarDayColumn, CalendarHourSlot } from './types';

export const STANDARD_MINUTES_PER_DAY = 1440;

export interface UnifiedAxisSlot {
  key: string;
  token: string;
  label: string;
  axisStartMinute: number;
  durationMinutes: number;
  isDstTransition?: boolean;
}

export interface DayAxisSlotPlacement {
  slot: CalendarHourSlot;
  axisStartMinute: number;
  axisDurationMinutes: number;
}

export interface DayAxisMapping {
  slots: readonly DayAxisSlotPlacement[];
  missingAxisSlots: readonly UnifiedAxisSlot[];
  dayDurationMinutes: number;
  mapElapsedMinute: (elapsedMinute: number, isEnd?: boolean) => number;
}

export interface UnifiedTimelineAxis {
  gutterSlots: readonly UnifiedAxisSlot[];
  totalAxisMinutes: number;
  dayMappings: readonly DayAxisMapping[];
}

/**
 * Safely resolves a Sorbet hue swatch, falling back when an untyped or missing
 * tone value arrives at runtime.
 */
export function resolveCalendarHue(
  theme: Theme,
  tone: SorbetHueName | undefined,
  fallback: SorbetHueName = 'blue'
): { tone: SorbetHueName; swatch: HueSwatch } {
  const safeTone: SorbetHueName =
    tone && Object.prototype.hasOwnProperty.call(theme.hues, tone)
      ? tone
      : fallback;
  return { tone: safeTone, swatch: theme.hues[safeTone] };
}

export function createStandardDayHours(): readonly CalendarHourSlot[] {
  return Array.from({ length: 24 }, (_, hour) => ({
    key: `h-${hour}`,
    label: `${String(hour).padStart(2, '0')}:00`,
    startMinuteOffset: hour * 60,
    durationMinutes: 60,
  }));
}

interface TaggedHourSlot {
  token: string;
  slot: CalendarHourSlot;
}

function tagDayHours(hours: readonly CalendarHourSlot[]): TaggedHourSlot[] {
  const counts = new Map<string, number>();
  return hours.map((slot) => {
    const occurrence = counts.get(slot.label) ?? 0;
    counts.set(slot.label, occurrence + 1);
    return { token: `${slot.label}#${occurrence}`, slot };
  });
}

function resolveDayDuration(
  day: CalendarDayColumn,
  hours: readonly CalendarHourSlot[]
): number {
  if (day.dayDurationMinutes !== undefined) {
    return Math.max(60, day.dayDurationMinutes);
  }
  const slotSum = hours.reduce((sum, slot) => sum + slot.durationMinutes, 0);
  return slotSum > 0 ? slotSum : STANDARD_MINUTES_PER_DAY;
}

/**
 * Builds a unified wall-clock Y-axis across all visible day columns so a
 * shared hour gutter aligns every day's events even when a 23h spring-forward
 * or 25h fall-back DST day appears next to standard 24h days.
 */
export function buildUnifiedTimelineAxis(
  days: readonly CalendarDayColumn[]
): UnifiedTimelineAxis {
  const fallbackHours = createStandardDayHours();
  if (days.length === 0) {
    const gutterSlots: UnifiedAxisSlot[] = fallbackHours.map((slot) => ({
      key: slot.key,
      token: `${slot.label}#0`,
      label: slot.label,
      axisStartMinute: slot.startMinuteOffset,
      durationMinutes: slot.durationMinutes,
      isDstTransition: slot.isDstTransition,
    }));
    return {
      gutterSlots,
      totalAxisMinutes: STANDARD_MINUTES_PER_DAY,
      dayMappings: [],
    };
  }

  const taggedDays = days.map((day) => {
    const hours = day.hours.length > 0 ? day.hours : fallbackHours;
    return {
      day,
      hours,
      tagged: tagDayHours(hours),
    };
  });

  const merged: Array<{
    key: string;
    token: string;
    label: string;
    durationMinutes: number;
    isDstTransition?: boolean;
  }> = [];

  for (const { tagged } of taggedDays) {
    let insertPos = 0;
    for (const item of tagged) {
      const existingIdx = merged.findIndex(
        (entry) => entry.token === item.token
      );
      if (existingIdx >= 0) {
        const existing = merged[existingIdx];
        if (existing) {
          existing.durationMinutes = Math.max(
            existing.durationMinutes,
            item.slot.durationMinutes
          );
          if (item.slot.isDstTransition) {
            existing.isDstTransition = true;
          }
        }
        insertPos = existingIdx + 1;
      } else {
        merged.splice(insertPos, 0, {
          key: item.slot.key,
          token: item.token,
          label: item.slot.label,
          durationMinutes: item.slot.durationMinutes,
          isDstTransition: item.slot.isDstTransition,
        });
        insertPos += 1;
      }
    }
  }

  let runningMinute = 0;
  const gutterSlots: UnifiedAxisSlot[] = merged.map((entry) => {
    const axisStartMinute = runningMinute;
    runningMinute += entry.durationMinutes;
    return {
      key: entry.key,
      token: entry.token,
      label: entry.label,
      axisStartMinute,
      durationMinutes: entry.durationMinutes,
      isDstTransition: entry.isDstTransition,
    };
  });

  const totalAxisMinutes = Math.max(60, runningMinute);
  const axisByToken = new Map<string, UnifiedAxisSlot>(
    gutterSlots.map((slot) => [slot.token, slot])
  );

  const dayMappings: DayAxisMapping[] = taggedDays.map(
    ({ day, hours, tagged }) => {
      const dayDurationMinutes = resolveDayDuration(day, hours);
      const presentTokens = new Set<string>();
      const placements: DayAxisSlotPlacement[] = [];

      for (const item of tagged) {
        const axisSlot = axisByToken.get(item.token);
        if (!axisSlot) continue;
        presentTokens.add(item.token);
        placements.push({
          slot: item.slot,
          axisStartMinute: axisSlot.axisStartMinute,
          axisDurationMinutes: axisSlot.durationMinutes,
        });
      }

      placements.sort(
        (a, b) => a.slot.startMinuteOffset - b.slot.startMinuteOffset
      );
      const missingAxisSlots = gutterSlots.filter(
        (axisSlot) => !presentTokens.has(axisSlot.token)
      );

      const mapElapsedMinute = (
        elapsedMinute: number,
        isEnd = false
      ): number => {
        if (placements.length === 0) return elapsedMinute;
        if (elapsedMinute < 0) return elapsedMinute;
        if (elapsedMinute > dayDurationMinutes) {
          return totalAxisMinutes + (elapsedMinute - dayDurationMinutes);
        }
        const first = placements[0];
        const last = placements[placements.length - 1];
        if (!first || !last) return elapsedMinute;

        if (elapsedMinute === dayDurationMinutes) {
          return last.axisStartMinute + last.axisDurationMinutes;
        }

        if (isEnd) {
          for (const placed of placements) {
            const slotStart = placed.slot.startMinuteOffset;
            const slotEnd = slotStart + placed.slot.durationMinutes;
            if (elapsedMinute > slotStart && elapsedMinute <= slotEnd) {
              const ratio =
                placed.slot.durationMinutes > 0
                  ? (elapsedMinute - slotStart) / placed.slot.durationMinutes
                  : 0;
              return (
                placed.axisStartMinute + ratio * placed.axisDurationMinutes
              );
            }
          }
          if (elapsedMinute <= first.slot.startMinuteOffset) {
            return first.axisStartMinute;
          }
          return last.axisStartMinute + last.axisDurationMinutes;
        }

        for (const placed of placements) {
          const slotStart = placed.slot.startMinuteOffset;
          const slotEnd = slotStart + placed.slot.durationMinutes;
          if (elapsedMinute >= slotStart && elapsedMinute < slotEnd) {
            const ratio =
              placed.slot.durationMinutes > 0
                ? (elapsedMinute - slotStart) / placed.slot.durationMinutes
                : 0;
            return placed.axisStartMinute + ratio * placed.axisDurationMinutes;
          }
        }

        return last.axisStartMinute + last.axisDurationMinutes;
      };

      return {
        slots: placements,
        missingAxisSlots,
        dayDurationMinutes,
        mapElapsedMinute,
      };
    }
  );

  return {
    gutterSlots,
    totalAxisMinutes,
    dayMappings,
  };
}
