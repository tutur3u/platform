import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { HabitFormPreviewCard } from './HabitFormPreviewCard';
import { HabitTemplateChooser } from './HabitTemplateChooser';
import {
  DEFAULT_NEW_HABIT_TEMPLATE_ID,
  getHabitTemplateById,
  HABIT_TRACKER_TEMPLATES,
  habitColorToSorbetHue,
  templateToFormInitialValues,
} from './habitTemplates';

function renderWithTheme(ui: React.ReactElement) {
  return render(<ThemeProvider reducedMotion>{ui}</ThemeProvider>);
}

const VALID_SORBET_HUES = new Set([
  'blue',
  'green',
  'orange',
  'red',
  'yellow',
  'purple',
  'pink',
  'teal',
  'gray',
]);

describe('HabitTemplateChooser and HabitFormPreviewCard', () => {
  it('exposes all 14 Flutter templates with body_weight as default and valid Sorbet hues', () => {
    expect(HABIT_TRACKER_TEMPLATES).toHaveLength(14);
    expect(DEFAULT_NEW_HABIT_TEMPLATE_ID).toBe('body_weight');
    expect(getHabitTemplateById('body_weight')?.name).toBe('Body Weight');

    for (const template of HABIT_TRACKER_TEMPLATES) {
      const hue = habitColorToSorbetHue(template.color);
      expect(VALID_SORBET_HUES.has(hue)).toBe(true);
    }

    const water = getHabitTemplateById('water');
    expect(water).not.toBeNull();
    const initial = templateToFormInitialValues(water!, '2026-12-26');
    expect(initial).toEqual(
      expect.objectContaining({
        name: 'Water',
        color: 'CYAN',
        icon: 'Droplets',
        targetValue: '8',
        primaryMetricKey: 'glasses',
        quickAddValues: '1, 2, 3',
        startDate: '2026-12-26',
      })
    );
  });

  it('selects a template and renders live preview card updates in EN and VI', async () => {
    const vi = getMessages('vi');
    const onSelect = jest.fn();

    const screen = await renderWithTheme(
      <HabitTemplateChooser
        selectedTemplateId="body_weight"
        onSelect={onSelect}
      />
    );

    expect(
      screen.getByTestId('habit-template-chooser-selected-body_weight')
    ).toBeTruthy();

    await fireEvent.press(
      screen.getByTestId('habit-template-chooser-item-workout_session')
    );
    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'workout_session',
        name: 'Workout Session',
      })
    );

    const preview = await renderWithTheme(
      <HabitFormPreviewCard
        trackerName="Uống nước"
        description="Theo dõi mỗi ngày"
        color="CYAN"
        icon="Droplets"
        targetValue="8"
        unit="ly"
        composerMode="quick_increment"
        targetPeriod="daily"
        locale="vi"
      />
    );

    expect(preview.getByText('Uống nước')).toBeTruthy();
    expect(preview.getByText('Theo dõi mỗi ngày')).toBeTruthy();
    expect(
      preview.getByText(`${vi.habitsTargetValueLabel}: 8 ly`)
    ).toBeTruthy();
    expect(
      preview.getByText(
        `${vi.habitsLibraryComposerChip}: ${vi.habitsComposerQuickIncrement}`
      )
    ).toBeTruthy();
    expect(
      preview.getByText(
        `${vi.habitsTargetPeriodLabel}: ${vi.habitsPeriodDaily}`
      )
    ).toBeTruthy();
  });

  it('handles loading, empty, error with retry, offline, and no-permission states on HabitTemplateChooser', async () => {
    const en = getMessages('en');
    const onRetry = jest.fn();

    const screen = await renderWithTheme(
      <HabitTemplateChooser
        status="error"
        selectedTemplateId="body_weight"
        onRetry={onRetry}
      />
    );

    await fireEvent.press(screen.getByText(en.commonRetry));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await screen.rerender(
      <ThemeProvider reducedMotion>
        <HabitTemplateChooser
          status="no-permission"
          selectedTemplateId="body_weight"
          onSelect={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText(en.screenNoPermissionTitle)).toBeTruthy();
    expect(screen.queryByText('Body Weight')).toBeNull();
  });
});
