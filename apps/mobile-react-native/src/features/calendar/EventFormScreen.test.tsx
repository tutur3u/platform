import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { EventFormScreen, type EventFormValues } from './EventFormScreen';

const baseEvent: EventFormValues = {
  title: 'Sprint Demo',
  location: 'Room 2',
  description: 'Review milestones',
  isAllDay: false,
  startLabel: 'Dec 25, 10:00',
  endLabel: 'Dec 25, 11:00',
  tone: 'blue',
  recurrence: 'none',
};

describe('EventFormScreen', () => {
  test('updates title, toggles all-day, selects color, and locks save while promise is open', async () => {
    const onChange = jest.fn();
    let resolveSave!: () => void;
    const onSave = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        })
    );

    await render(
      <ThemeProvider reducedMotion>
        <EventFormScreen
          status="ready"
          mode="create"
          values={baseEvent}
          onChange={onChange}
          onPressStart={jest.fn()}
          onPressEnd={jest.fn()}
          onSave={onSave}
        />
      </ThemeProvider>
    );

    await fireEvent.changeText(
      screen.getByTestId('event-form-title'),
      'Launch Sync'
    );
    expect(onChange).toHaveBeenCalledWith({
      ...baseEvent,
      title: 'Launch Sync',
    });

    await fireEvent.press(screen.getByTestId('event-form-all-day'));
    expect(onChange).toHaveBeenCalledWith({ ...baseEvent, isAllDay: true });

    await fireEvent.press(screen.getByTestId('event-color-purple'));
    expect(onChange).toHaveBeenCalledWith({ ...baseEvent, tone: 'purple' });

    const saveBtn = screen.getByTestId('event-form-save');
    await fireEvent.press(saveBtn);
    await fireEvent.press(saveBtn);
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith(baseEvent);

    await act(async () => {
      resolveSave();
      await Promise.resolve();
    });
    await fireEvent.press(screen.getByTestId('event-form-save'));
    expect(onSave).toHaveBeenCalledTimes(2);
  });

  test('refuses save when title is blank and keeps form visible while offline', async () => {
    const onSave = jest.fn();
    await render(
      <ThemeProvider reducedMotion>
        <EventFormScreen
          status="ready"
          offline
          mode="edit"
          values={{ ...baseEvent, title: '   ' }}
          onChange={jest.fn()}
          onPressStart={jest.fn()}
          onPressEnd={jest.fn()}
          onSave={onSave}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('screen-offline-banner')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('event-form-save'));
    expect(screen.getByText('Title is required')).toBeOnTheScreen();
    expect(onSave).not.toHaveBeenCalled();
  });

  test('localizes color accessibility labels in Vietnamese, confirms discard on dirty back, and locks inputs while saving', async () => {
    const onBack = jest.fn();
    let resolveSave!: () => void;
    const onSave = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        })
    );

    await render(
      <ThemeProvider reducedMotion>
        <EventFormScreen
          status="ready"
          locale="vi"
          mode="create"
          isDirty
          values={baseEvent}
          onChange={jest.fn()}
          onPressStart={jest.fn()}
          onPressEnd={jest.fn()}
          onSave={onSave}
          onBack={onBack}
        />
      </ThemeProvider>
    );

    expect(
      screen.getByTestId('event-color-blue').props.accessibilityLabel
    ).not.toBe('blue');

    await fireEvent.press(screen.getByLabelText('Quay lại'));
    expect(screen.getByTestId('event-form-discard-dialog')).toBeOnTheScreen();
    expect(onBack).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByText('Hủy'));

    await fireEvent.press(screen.getByTestId('event-form-save'));
    expect(screen.getByTestId('event-form-title').props.editable).toBe(false);

    await act(async () => {
      resolveSave();
      await Promise.resolve();
    });
  });
});
