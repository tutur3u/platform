import type { HabitTracker } from '../../../logic/habits';
import type { IconName, SorbetHueName } from '../../../ui';

export interface HabitVisual {
  readonly icon: IconName;
  readonly hue: SorbetHueName;
}

const ICONS: Readonly<Record<string, HabitVisual>> = {
  Droplets: { icon: 'water', hue: 'blue' },
  Utensils: { icon: 'restaurant', hue: 'orange' },
  Dumbbell: { icon: 'barbell', hue: 'green' },
  Timer: { icon: 'timer', hue: 'purple' },
  Moon: { icon: 'moon', hue: 'teal' },
  Smile: { icon: 'happy', hue: 'pink' },
  CheckCircle2: { icon: 'checkmark-circle', hue: 'gray' },
  Plus: { icon: 'add-circle', hue: 'gray' },
  BookOpen: { icon: 'book', hue: 'blue' },
  Code2: { icon: 'code-slash', hue: 'blue' },
  Flame: { icon: 'flame', hue: 'blue' },
  Footprints: { icon: 'footsteps', hue: 'blue' },
  Repeat: { icon: 'repeat', hue: 'blue' },
  ShieldPlus: { icon: 'medkit', hue: 'blue' },
  SlidersHorizontal: { icon: 'options', hue: 'blue' },
  Snowflake: { icon: 'snow', hue: 'blue' },
};
const OTHER: HabitVisual = { icon: 'checkmark-circle', hue: 'gray' };

const HUES: Readonly<Record<string, SorbetHueName>> = {
  CYAN: 'teal',
  GRAY: 'gray',
  GREEN: 'green',
  INDIGO: 'purple',
  ORANGE: 'orange',
  PINK: 'pink',
  PURPLE: 'purple',
  RED: 'red',
  YELLOW: 'yellow',
};

/** Blue is what a habit has when nobody chose a colour, so the icon decides. */
export function visualOf({
  icon,
  color,
}: Pick<HabitTracker, 'icon' | 'color'>): HabitVisual {
  const visual = ICONS[icon] ?? OTHER;
  return { ...visual, hue: HUES[color.toUpperCase()] ?? visual.hue };
}
