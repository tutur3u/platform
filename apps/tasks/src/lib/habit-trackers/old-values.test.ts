import { describe, expect, it } from 'vitest';
import { updateHabitTrackerEntry } from './edits';
import { database, entry, habit, habits, type Row } from './edits.test-fixture';

const option = (value: string) => ({ label: value, value });
const fields = [
  ...habit.input_schema,
  {
    key: 'place',
    label: 'Place',
    type: 'select',
    required: true,
    options: [option('home'), option('work')],
  },
];

/** An entry of a habit whose fields changed after it was logged. */
function logged(values: Row, tracker: Row = {}) {
  const row: Row = { ...entry('a', '2026-12-02', 2), values };
  const db = database({
    ...habits({ ...habit, input_schema: fields, ...tracker }),
    workspace_habit_tracker_entries: [row],
  });
  const edit = (change: Parameters<typeof updateHabitTrackerEntry>[5]) =>
    updateHabitTrackerEntry(db, 'ws-1', 'habit-1', 'a', 'me', change);
  return { row, edit };
}

describe('editing an entry from before its habit changed', () => {
  // "mood" is no field and "gym" no option any more.
  const old = { glasses: 2, place: 'gym', mood: 'calm' };

  it('keeps every value when only the note changes', async () => {
    const { row, edit } = logged(old);
    await edit({ note: 'late' });
    expect(row).toMatchObject({ note: 'late', primary_value: 2 });
    expect(row.values).toEqual(old);
  });

  it('keeps what an app leaves out because it cannot show it', async () => {
    const { row, edit } = logged(old);
    await edit({ values: { glasses: 7 } });
    expect(row.values).toEqual({ ...old, glasses: 7 });
    expect(row.primary_value).toBe(7);
  });

  it('takes another choice, and still no unknown one', async () => {
    const { row, edit } = logged(old);
    await edit({ values: { glasses: 2, place: 'work' } });
    expect(row.values).toEqual({ ...old, place: 'work' });
    await expect(
      edit({ values: { glasses: 2, place: 'moon' } })
    ).rejects.toThrow('Missing required field: Place');
    expect(row.values).toEqual({ ...old, place: 'work' });
  });

  it('never takes a new value for a field that is gone', async () => {
    const { row, edit } = logged(old);
    await edit({ values: { ...old, mood: 'loud', weather: 'rain' } });
    expect(row.values).toEqual(old);
  });

  it('lets go of an old choice, and of a value the field can still hold', async () => {
    const optional = fields.map((field) => ({ ...field, required: false }));
    const { row, edit } = logged(
      { ...old, note: 'x' },
      {
        input_schema: [...optional, { key: 'note', label: 'N', type: 'text' }],
      }
    );
    await edit({ values: { glasses: 2, place: null } });
    expect(row.values).toEqual({ glasses: 2, place: null, mood: 'calm' });
  });

  it('keeps a text when its field became a number', async () => {
    const { row, edit } = logged(
      { glasses: 2, place: 'home', size: 'large' },
      {
        input_schema: [
          ...fields,
          { key: 'size', label: 'Size', type: 'number' },
        ],
      }
    );
    await edit({ note: 'late' });
    expect(row.values).toMatchObject({ size: 'large' });
    await edit({ values: { glasses: 2, place: 'home', size: 3 } });
    expect(row.values).toMatchObject({ size: 3 });
  });

  it('still takes a fact away from a workout', async () => {
    const { row, edit } = logged(
      { workout_kind: 'yoga', duration_minutes: 30, mood: 'calm' },
      { input_schema: [], use_case: 'workout_session' }
    );
    await edit({ values: { workout_kind: null } });
    expect(row.values).toMatchObject({ duration_minutes: 30, mood: 'calm' });
    expect(row.values).not.toHaveProperty('workout_kind');
  });

  it('keeps the exercises of a habit that is no workout any more', async () => {
    const squats = {
      exercise_name: 'Squats',
      sets: 3,
      reps: 5,
      weight: null,
      unit: null,
      notes: null,
    };
    const { row, edit } = logged({ ...old, exercise_blocks: [squats] });
    await edit({ values: { glasses: 7 } });
    expect(row.values).toMatchObject({ glasses: 7, exercise_blocks: [squats] });
    await edit({ values: { glasses: 7, exercise_blocks: null } });
    expect(row.values).not.toHaveProperty('exercise_blocks');
  });
});
