import type { HabitTemplateTexts } from '../habit-templates';

export const enHabitTemplates: HabitTemplateTexts = {
  templates: {
    body_weight: { name: 'Body weight', description: 'Once a day' },
    workout_session: {
      name: 'Workout',
      description: 'Exercises with sets, reps and weight',
    },
    strength_lift: {
      name: 'Strength training',
      description: 'Your main lifts, 4 times a week',
    },
    push_ups: { name: 'Push-ups', description: '100 a day' },
    pull_ups: { name: 'Pull-ups', description: '20 a day' },
    steps: { name: 'Steps', description: '6,000 a day' },
    water: { name: 'Water', description: '8 glasses a day' },
    sleep: { name: 'Sleep', description: '8 hours a night' },
    stretching: { name: 'Stretching', description: 'Once a day' },
    meditation: { name: 'Meditation', description: 'Once a day' },
    sauna: { name: 'Sauna', description: '3 times a week' },
    medication: { name: 'Medication', description: 'Once a day' },
    no_social_media: { name: 'No social media', description: 'Once a day' },
    custom: { name: 'Something else', description: 'Set it up yourself' },
  },
  fields: {
    Note: 'Note',
    Done: 'Done',
    Weight: 'Weight',
    Session: 'Session',
    'Total sets': 'Total sets',
    'Total reps': 'Total reps',
    'Total volume': 'Total volume',
    Value: 'Value',
  },
  units: {
    glass: 'glasses',
    hours: 'hours',
  },
};
