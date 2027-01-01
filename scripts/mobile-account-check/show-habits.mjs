/** Made-up habits with two weeks of entries, for pictures of the screens. */
const DAY_MS = 86_400_000;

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
