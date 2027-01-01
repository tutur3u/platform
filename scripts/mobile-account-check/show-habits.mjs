/** Made-up habits with two weeks of entries, for pictures of the screens. */
const DAY_MS = 86_400_000;
/** The Monday of the week that a day belongs to. */
export const mondayOf = (day) => {
  const time = Date.parse(`${day}T12:00:00Z`);
  const since = (new Date(time).getUTCDay() + 6) % 7;
  return new Date(time - since * DAY_MS).toISOString().slice(0, 10);
};

const field = (key, type, unit) => ({
  key,
  label: key,
  type,
  ...(unit && { unit }),
  required: true,
});
const counted = {
  tracking_mode: 'event_log',
  aggregation_strategy: 'sum',
  primary_metric_key: 'value',
  composer_mode: 'measurement',
};
const once = {
  tracking_mode: 'daily_summary',
  target_value: 1,
};

/** Each habit, and what its days had: today first, then the days before. */
export const SHOWN = [
  {
    habit: {
      ...counted,
      id: 'show-water',
      name: 'Water',
      icon: 'Droplets',
      target_value: 2000,
      input_schema: [field('value', 'number', 'ml')],
      quick_add_values: [250, 500],
    },
    days: [750, 2000, 2250, 1000, 2000, 2000, 0, 2000, 2000, 1500, 2000],
  },
  {
    habit: {
      ...counted,
      id: 'show-guitar',
      name: 'Guitar practice',
      icon: 'Timer',
      target_value: 30,
      input_schema: [field('value', 'duration', 'min')],
      quick_add_values: [10],
    },
    days: [0, 30, 0, 45, 10, 30, 30, 0, 30],
  },
  {
    habit: {
      ...counted,
      id: 'show-run',
      name: 'Morning run along the river',
      icon: 'Dumbbell',
      target_period: 'weekly',
      // More than the days below can reach, whatever day of the week it is.
      target_value: 4,
      input_schema: [field('value', 'number', 'runs')],
      quick_add_values: [1],
    },
    days: [1, 0, 1, 0, 0, 1, 0, 1],
  },
  {
    habit: {
      ...once,
      id: 'show-mood',
      name: 'Mood',
      icon: 'Smile',
      aggregation_strategy: 'max',
      primary_metric_key: 'rating',
      composer_mode: 'measurement',
      input_schema: [field('rating', 'number')],
    },
    days: [0, 4, 3, 5, 2, 4],
  },
  {
    habit: {
      ...once,
      id: 'show-read',
      name: 'Read ten pages',
      icon: 'BookOpen',
      aggregation_strategy: 'boolean_any',
      primary_metric_key: 'done',
      composer_mode: 'quick_check',
      input_schema: [field('done', 'boolean')],
    },
    days: [1, 1, 1, 0, 1, 1, 1],
  },
];

/** The entries of SHOWN as the phone would have sent them. */
export const shownEntries = (now = Date.now()) =>
  SHOWN.flatMap(({ habit, days }) =>
    days.flatMap((value, before) => {
      if (!value) return [];
      const entry_date = new Date(now - before * DAY_MS)
        .toISOString()
        .slice(0, 10);
      const { primary_metric_key: key } = habit;
      return [
        {
          habit: habit.id,
          entry_date,
          occurred_at: `${entry_date}T00:00:01.000Z`,
          values: { [key]: key === 'done' ? true : value },
        },
      ];
    })
  );

/**
 * What the garden says with these entries, and with a mood for today. This is
 * written apart from the app's own rules, so that it can prove them wrong: 10
 * points for each day that reached its goal and 20 for each week that did, which
 * takes five such days. The days move with the date, so the weeks do as well.
 */
export function shownGarden(now, { mood = 0 } = {}) {
  let points = 0;
  for (const { habit, days } of SHOWN) {
    const weeks = new Map();
    for (const [before, shown] of days.entries()) {
      const value = habit.id === 'show-mood' && before === 0 ? mood : shown;
      const day = new Date(now - before * DAY_MS).toISOString().slice(0, 10);
      const isWeekly = habit.target_period === 'weekly';
      const isReached = value >= habit.target_value;
      if (!isWeekly && isReached) points += 10;
      const monday = mondayOf(day);
      const counted = isWeekly ? value : Number(isReached);
      weeks.set(monday, (weeks.get(monday) ?? 0) + counted);
    }
    const wanted = habit.target_period === 'weekly' ? habit.target_value : 5;
    for (const count of weeks.values()) if (count >= wanted) points += 20;
  }
  // Levels begin at 0, 50, 150, 300 and 500 points.
  const level = [0, 50, 150, 300, 500].filter((start) => points >= start);
  return `Level ${level.length}, ${points} points`;
}
