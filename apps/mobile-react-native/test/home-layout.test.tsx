import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { DashboardScreen } from '../src/features/dashboard/DashboardScreen';
import type { HomeLayout } from '../src/features/dashboard/homeLayout';
import { Text, ThemeProvider } from '../src/ui';

const initial: HomeLayout = [
  { id: 'calendar', wide: false },
  { id: 'tasks', wide: false },
  { id: 'habits', wide: true },
];
const date = 'Wednesday, September 30';
async function open(
  load = async () => initial,
  save = jest.fn(async (_rows: HomeLayout) => {})
) {
  await render(
    <ThemeProvider reducedMotion>
      <DashboardScreen
        status="ready"
        hourOfDay={8}
        dateLabel={date}
        home={{
          preferences: { scope: 'one', initial, load, save },
          cards: {
            tasks: <Text>Due today</Text>,
            calendar: <Text>Event</Text>,
            habits: <Text>Daily</Text>,
          },
        }}
      />
    </ThemeProvider>
  );
  return save;
}
const tap = (text: string) => fireEvent.press(screen.getByText(text));
const action = (text: string) => fireEvent.press(screen.getByLabelText(text));

test('a failed read shows the default cards, allows recovery and keeps failed edits', async () => {
  const save = jest
    .fn(async (_rows: HomeLayout) => {})
    .mockRejectedValueOnce(new Error('locked'));
  await open(async () => {
    throw new Error('locked');
  }, save);
  expect(
    await screen.findByText('Could not load your layout.')
  ).toBeOnTheScreen();
  expect(screen.getByText('Due today')).toBeOnTheScreen();
  await tap('Customize Home');
  await action('Move up Tasks');
  await tap('Done');
  expect(
    await screen.findByText('Could not save your layout. Try again.')
  ).toBeOnTheScreen();
  await tap('Done');
  expect(save).toHaveBeenLastCalledWith([initial[1], initial[0], initial[2]]);
  expect(await screen.findByText('Due today')).toBeOnTheScreen();
});
test('Home wraps its header and offers resizing only with room for two columns', async () => {
  const save = await open();
  expect(screen.getByText(date).props.numberOfLines).toBeUndefined();
  expect(screen.getByText('Good morning').props.numberOfLines).toBe(2);
  await tap('Customize Home');
  const resize = (width: number) =>
    fireEvent(screen.getByTestId('home-card-grid'), 'layout', {
      nativeEvent: { layout: { width } },
    });
  await resize(639);
  expect(screen.queryByLabelText('Make wide Tasks')).toBeNull();
  await resize(640);
  await action('Make wide Tasks');
  expect(screen.getByLabelText('Make compact Tasks')).toBeOnTheScreen();
  await action('Remove Habits');
  await tap('Add Habits');
  expect(screen.getByLabelText('Make compact Habits')).toBeOnTheScreen();
  await tap('Reset');
  await tap('Done');
  expect(save).toHaveBeenLastCalledWith(initial);
});
