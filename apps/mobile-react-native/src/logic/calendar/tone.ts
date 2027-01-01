// Mirrors apps/mobile/lib/features/calendar/utils/event_tone.dart and event_colors.dart

import { isRecord } from '../shared/json';
import type { CalendarEvent } from './types';

export type CalendarEventTone =
  | 'red'
  | 'orange'
  | 'yellow'
  | 'green'
  | 'teal'
  | 'blue'
  | 'purple'
  | 'pink'
  | 'gray';

const namedTones: Readonly<Record<string, CalendarEventTone>> = {
  RED: 'red',
  PINK: 'pink',
  PURPLE: 'purple',
  DEEP_PURPLE: 'purple',
  INDIGO: 'purple',
  TEAL: 'teal',
  GREEN: 'green',
  LIGHT_GREEN: 'green',
  LIME: 'green',
  YELLOW: 'yellow',
  AMBER: 'yellow',
  ORANGE: 'orange',
  DEEP_ORANGE: 'orange',
  BROWN: 'orange',
  GRAY: 'gray',
  GREY: 'gray',
  BLUE_GREY: 'gray',
};

function toneOfRgb(value: unknown): CalendarEventTone | null {
  if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/iu.test(value)) return null;
  const rgb = Number.parseInt(value.slice(1), 16);
  const red = rgb >> 16;
  const green = (rgb >> 8) & 0xff;
  const blue = rgb & 0xff;
  const max = Math.max(red, green, blue);
  const spread = max - Math.min(red, green, blue);
  if (max === 0 || spread / max < 0.12) return 'gray';
  const sector =
    max === red
      ? ((green - blue) / spread + 6) % 6
      : max === green
        ? (blue - red) / spread + 2
        : (red - green) / spread + 4;
  const hue = sector * 60;
  if (hue < 15 || hue >= 345) return 'red';
  if (hue < 45) return 'orange';
  if (hue < 70) return 'yellow';
  if (hue < 165) return 'green';
  if (hue < 195) return 'teal';
  if (hue < 255) return 'blue';
  return hue < 290 ? 'purple' : 'pink';
}

/** The event's own color, or its calendar's when Google says it inherits it. */
export function getCalendarEventTone(event: CalendarEvent): CalendarEventTone {
  const google = event.schedulingMetadata?.['google_color'];
  if (isRecord(google) && google['version'] === 1) {
    const inherited =
      google['inherited'] === true ? toneOfRgb(event.sourceColor) : null;
    const tone = inherited ?? toneOfRgb(google['background']);
    if (tone) return tone;
  }
  const color = event.color ?? event.sourceColor ?? '';
  return toneOfRgb(color) ?? namedTones[color.toUpperCase()] ?? 'blue';
}
