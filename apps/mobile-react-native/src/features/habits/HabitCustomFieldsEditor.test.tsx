import React from 'react';
import { BackHandler } from 'react-native';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { HabitCustomFieldsEditor } from './HabitCustomFieldsEditor';
import { finalizeFieldKey } from './habitFieldDrafts';
import type { HabitFieldSchemaWithExtras } from './partsTypes';

function renderWithTheme(ui: React.ReactElement) {
  return render(<ThemeProvider reducedMotion>{ui}</ThemeProvider>);
}

const INITIAL_SCHEMA: readonly HabitFieldSchemaWithExtras[] = [
  {
    key: 'glasses',
    label: 'Glasses',
    type: 'number',
    unit: 'glass',
    required: true,
    options: [],
    serverHint: 'keep-me',
  },
  {
    key: 'intensity',
    label: 'Intensity',
    type: 'select',
    unit: null,
    required: false,
    options: [
      { label: 'Easy', value: 'easy' },
      { label: 'Hard', value: 'hard' },
    ],
  },
];

const id = (part: string) => `habit-custom-fields-editor-${part}`;

describe('HabitCustomFieldsEditor', () => {
  it('takes the underscores off both ends of a key', () => {
    expect(finalizeFieldKey('__a__b__')).toBe('a__b');
    expect(finalizeFieldKey('___')).toBe('');
    const long = `a${'_'.repeat(200_000)}b`;
    expect(finalizeFieldKey(long)).toBe(long);
  });

  it('keeps counting the main field while another one is named', async () => {
    const onChange = jest.fn();
    const screen = await renderWithTheme(
      <HabitCustomFieldsEditor
        scopeKey="acct-1:ws-1"
        canManage
        defaultExpanded
        initialSchema={[{ ...INITIAL_SCHEMA[0]!, key: 'value' }]}
        initialPrimaryMetricKey="value"
        onChange={onChange}
      />
    );
    await fireEvent.press(screen.getByTestId(id('add')));
    for (const [name, key] of [
      ['', 'field_2'],
      ['Đ', 'd'],
      ['Value', 'value_2'],
      ['Mood', 'mood'],
    ] as const) {
      await fireEvent.changeText(screen.getByTestId(id('label-1')), name);
      expect(screen.getByTestId(id('key-1')).props.value).toBe(key);
      expect(onChange.mock.lastCall[0].primaryMetricKey).toBe('value');
    }
    // Two fields share a key for a moment.
    for (const key of ['value', 'feeling']) {
      await fireEvent.changeText(screen.getByTestId(id('key-1')), key);
      expect(onChange.mock.lastCall[0].primaryMetricKey).toBe('value');
    }
    await fireEvent.changeText(screen.getByTestId(id('label-0')), 'Cups');
    expect(onChange.mock.lastCall[0].primaryMetricKey).toBe('cups');
  });

  it('counts the same field once a habit has entries, and says what a unit does', async () => {
    const en = getMessages('en');
    const screen = await renderWithTheme(
      <HabitCustomFieldsEditor
        scopeKey="acct-1:ws-1"
        habitId="h-1"
        canManage
        defaultExpanded
        initialSchema={INITIAL_SCHEMA}
        initialPrimaryMetricKey="glasses"
        fieldKeysWithEntries={['glasses']}
      />
    );
    expect(screen.getByText(en.habitsMetricLocked)).toBeTruthy();
    for (const part of ['primary-metric', 'type-0']) {
      expect(
        screen.getByTestId(id(part)).props.accessibilityState?.disabled
      ).toBe(true);
    }
    expect(screen.queryByTestId(id('remove-0'))).toBeNull();
    expect(screen.getByTestId(id('remove-1'))).toBeTruthy();
    expect(screen.queryByText(en.habitsUnitChangeExistingEntries)).toBeNull();
    await fireEvent.changeText(screen.getByTestId(id('unit-0')), 'ml');
    expect(screen.getByText(en.habitsUnitChangeExistingEntries)).toBeTruthy();
  });

  it('keeps the stored value of a renamed option', async () => {
    const onChange = jest.fn();
    const screen = await renderWithTheme(
      <HabitCustomFieldsEditor
        scopeKey="acct-1:ws-1"
        habitId="h-1"
        canManage
        defaultExpanded
        initialSchema={INITIAL_SCHEMA}
        initialPrimaryMetricKey="glasses"
        fieldKeysWithEntries={['intensity']}
        onChange={onChange}
      />
    );
    const options = async (text: string) => {
      await fireEvent.changeText(screen.getByTestId(id('options-1')), text);
      return onChange.mock.lastCall[0].inputSchema[1].options;
    };
    expect(await options('Easy, Hard, Brutal')).toEqual([
      { label: 'Easy', value: 'easy' },
      { label: 'Hard', value: 'hard' },
      { label: 'Brutal', value: 'brutal' },
    ]);
    expect(screen.queryByText(/^Old entries/)).toBeNull();
    expect(await options('Light, Hard')).toEqual([
      { label: 'Light', value: 'easy' },
      { label: 'Hard', value: 'hard' },
    ]);
    expect(
      screen.getByText(
        'Old entries with "Easy" will now show "Light". For a different choice, add it at the end and keep "Easy".'
      )
    ).toBeTruthy();
    expect(await options('Hard')).toEqual([{ label: 'Hard', value: 'hard' }]);
  });

  it('adds fields up to 4, auto-slugifies keys until manual edit, and validates uniqueness and select options', async () => {
    const en = getMessages('en');
    const onSave = jest.fn();

    const screen = await renderWithTheme(
      <HabitCustomFieldsEditor
        scopeKey="acct-1:ws-1"
        habitId="h-1"
        canManage
        defaultExpanded
        initialSchema={INITIAL_SCHEMA}
        initialPrimaryMetricKey="glasses"
        onSave={onSave}
      />
    );

    // Add 3rd and 4th fields; Add button becomes disabled at 4
    await fireEvent.press(screen.getByTestId('habit-custom-fields-editor-add'));
    await fireEvent.press(screen.getByTestId('habit-custom-fields-editor-add'));
    expect(
      screen.getByTestId('habit-custom-fields-editor-add').props
        .accessibilityState?.disabled
    ).toBe(true);

    // Auto-slugify from label on field index 2
    await fireEvent.changeText(
      screen.getByTestId('habit-custom-fields-editor-label-2'),
      'Water Intake'
    );
    expect(
      screen.getByTestId('habit-custom-fields-editor-key-2').props.value
    ).toBe('water_intake');

    // Manual key edit stops auto-slugify on label change
    await fireEvent.changeText(
      screen.getByTestId('habit-custom-fields-editor-key-2'),
      'glasses'
    );
    await fireEvent.changeText(
      screen.getByTestId('habit-custom-fields-editor-label-2'),
      'Daily Water'
    );
    expect(
      screen.getByTestId('habit-custom-fields-editor-key-2').props.value
    ).toBe('glasses');

    // Duplicate key rejected on save
    await fireEvent.press(
      screen.getByTestId('habit-custom-fields-editor-save')
    );
    expect(onSave).not.toHaveBeenCalled();
    expect(
      screen.getAllByText(en.habitsFieldKeysUnique).length
    ).toBeGreaterThanOrEqual(1);

    // Fix duplicate key, then break select options on field index 1
    await fireEvent.changeText(
      screen.getByTestId('habit-custom-fields-editor-key-2'),
      'daily_water'
    );
    await fireEvent.changeText(
      screen.getByTestId('habit-custom-fields-editor-options-1'),
      '   '
    );
    await fireEvent.press(
      screen.getByTestId('habit-custom-fields-editor-save')
    );
    expect(onSave).not.toHaveBeenCalled();
    expect(
      screen.getAllByText(en.habitsSelectOptionsRequired).length
    ).toBeGreaterThanOrEqual(1);
  });

  it('asks with the field name and server behavior when removing a field that already has entries', async () => {
    const en = getMessages('en');
    const onSave = jest.fn();

    const screen = await renderWithTheme(
      <HabitCustomFieldsEditor
        scopeKey="acct-1:ws-1"
        habitId="h-1"
        canManage
        defaultExpanded
        initialSchema={INITIAL_SCHEMA}
        initialPrimaryMetricKey="glasses"
        fieldKeysWithEntries={['intensity']}
        onSave={onSave}
      />
    );

    // Tapping remove on a field with existing entries opens confirmation dialog
    await fireEvent.press(
      screen.getByTestId('habit-custom-fields-editor-remove-1')
    );
    const dialog = screen.getByTestId('habit-remove-field-dialog');
    expect(within(dialog).getByText(en.habitsRemoveFieldTitle)).toBeTruthy();
    expect(within(dialog).getByText(/Intensity/)).toBeTruthy();

    // Cancel keeps the field
    await fireEvent.press(within(dialog).getByText(en.commonCancel));
    expect(
      screen.getByTestId('habit-custom-fields-editor-card-1')
    ).toBeTruthy();

    // Confirm removes it and hides the remove button on the last field
    await fireEvent.press(
      screen.getByTestId('habit-custom-fields-editor-remove-1')
    );
    await fireEvent.press(
      within(screen.getByTestId('habit-remove-field-dialog')).getByText(
        en.habitsRemoveFieldAction
      )
    );
    expect(
      screen.queryByTestId('habit-custom-fields-editor-card-1')
    ).toBeNull();
    expect(
      screen.queryByTestId('habit-custom-fields-editor-remove-1')
    ).toBeNull();

    await fireEvent.press(
      screen.getByTestId('habit-custom-fields-editor-save')
    );
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        primaryMetricKey: 'glasses',
      })
    );
  });

  it('never silently drops typed select options or unit when changing a field type, and warns inline', async () => {
    const en = getMessages('en');

    const screen = await renderWithTheme(
      <HabitCustomFieldsEditor
        scopeKey="acct-1:ws-1"
        habitId="h-1"
        canManage
        defaultExpanded
        initialSchema={INITIAL_SCHEMA}
        initialPrimaryMetricKey="glasses"
        fieldKeysWithEntries={['intensity']}
      />
    );

    // Switch Intensity (select with "Easy, Hard") to Text
    await fireEvent.press(
      screen.getByTestId('habit-custom-fields-editor-type-1')
    );
    await fireEvent.press(screen.getByText(en.habitsFieldTypeText));

    // Typed options remain visible in draft and warning banners appear
    expect(
      screen.getByTestId('habit-custom-fields-editor-options-1').props.value
    ).toBe('Easy, Hard');
    expect(screen.getByText(en.habitsFieldTypeChangeOptionsKept)).toBeTruthy();
    expect(
      screen.getByText(en.habitsFieldTypeChangeExistingEntries)
    ).toBeTruthy();

    // Switching back to Select restores editing with typed options intact
    await fireEvent.press(
      screen.getByTestId('habit-custom-fields-editor-type-1')
    );
    await fireEvent.press(screen.getByText(en.habitsFieldTypeSelect));
    expect(
      screen.getByTestId('habit-custom-fields-editor-options-1').props.value
    ).toBe('Easy, Hard');
    expect(screen.queryByText(en.habitsFieldTypeChangeOptionsKept)).toBeNull();
  });

  it('keeps typed text on failed save, carries unknown field and record props, and resets on scopeKey change', async () => {
    let rejectFirstSave: ((err: Error) => void) | undefined;
    const onSave = jest
      .fn()
      .mockImplementationOnce(() => Promise.reject(new Error('Server timeout')))
      .mockImplementationOnce(
        () =>
          new Promise<void>((_resolve, reject) => {
            rejectFirstSave = reject;
          })
      );

    const screen = await renderWithTheme(
      <HabitCustomFieldsEditor
        scopeKey="acct-1:ws-1"
        habitId="h-1"
        canManage
        defaultExpanded
        initialSchema={INITIAL_SCHEMA}
        initialPrimaryMetricKey="glasses"
        preservedFields={{ legacyVersion: 3 }}
        onSave={onSave}
      />
    );

    await fireEvent.changeText(
      screen.getByTestId('habit-custom-fields-editor-label-0'),
      'Cups of Water'
    );
    await fireEvent.press(
      screen.getByTestId('habit-custom-fields-editor-save')
    );

    // Failed save keeps typed label and shows error inline
    expect(
      screen.getByTestId('habit-custom-fields-editor-label-0').props.value
    ).toBe('Cups of Water');
    expect(screen.getByText('Server timeout')).toBeTruthy();
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        preservedFields: { legacyVersion: 3 },
        inputSchema: expect.arrayContaining([
          expect.objectContaining({
            label: 'Cups of Water',
            serverHint: 'keep-me',
          }),
        ]),
      })
    );

    // Start second save, then switch scopeKey before it rejects
    await fireEvent.press(
      screen.getByTestId('habit-custom-fields-editor-save')
    );
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <HabitCustomFieldsEditor
          scopeKey="acct-2:ws-2"
          habitId={null}
          defaultExpanded
          initialSchema={[]}
          initialPrimaryMetricKey=""
          onSave={onSave}
        />
      </ThemeProvider>
    );

    rejectFirstSave?.(new Error('Stale workspace error'));
    await Promise.resolve();
    expect(screen.queryByText('Stale workspace error')).toBeNull();
    expect(
      screen.queryByTestId('habit-custom-fields-editor-card-0')
    ).toBeNull();
  });

  it('prompts on Android BackHandler when dirty, and hides everything on no-permission', async () => {
    const en = getMessages('en');
    const vi = getMessages('vi');
    const onBack = jest.fn();
    let hardwareBackCallback: (() => boolean) | undefined;
    const backSpy = jest
      .spyOn(BackHandler, 'addEventListener')
      .mockImplementation((_event, handler) => {
        hardwareBackCallback = handler as () => boolean;
        return { remove: jest.fn() };
      });

    try {
      const screen = await renderWithTheme(
        <HabitCustomFieldsEditor
          standalone
          scopeKey="acct-1:ws-1"
          habitId="h-1"
          canManage
          defaultExpanded
          initialSchema={INITIAL_SCHEMA}
          initialPrimaryMetricKey="glasses"
          onBack={onBack}
          onSave={jest.fn()}
        />
      );

      await fireEvent.changeText(
        screen.getByTestId('habit-custom-fields-editor-label-0'),
        'Edited'
      );
      await act(async () => {
        hardwareBackCallback?.();
      });
      expect(onBack).not.toHaveBeenCalled();
      expect(
        screen.getByTestId('habit-custom-fields-editor-discard-dialog')
      ).toBeTruthy();

      await fireEvent.press(
        within(
          screen.getByTestId('habit-custom-fields-editor-discard-dialog')
        ).getByText(en.guestDiscardAction)
      );
      expect(onBack).toHaveBeenCalledTimes(1);

      // Offline VI preserves saved fields and localized placeholders
      await screen.rerender(
        <ThemeProvider reducedMotion>
          <HabitCustomFieldsEditor
            standalone
            status="error"
            offline
            locale="vi"
            scopeKey="acct-1:ws-1"
            habitId="h-1"
            defaultExpanded
            initialSchema={INITIAL_SCHEMA}
            initialPrimaryMetricKey="glasses"
          />
        </ThemeProvider>
      );
      expect(screen.getByTestId('screen-offline-banner')).toBeTruthy();
      expect(
        screen.getByTestId('habit-custom-fields-editor-label-0').props
          .placeholder
      ).toBe(vi.inputPlaceholderFieldLabel);

      // no-permission shows only general Habits title and no fields or actions
      await screen.rerender(
        <ThemeProvider reducedMotion>
          <HabitCustomFieldsEditor
            standalone
            status="no-permission"
            scopeKey="acct-1:ws-1"
            habitId="h-1"
            defaultExpanded
            initialSchema={INITIAL_SCHEMA}
            initialPrimaryMetricKey="glasses"
            onSave={jest.fn()}
          />
        </ThemeProvider>
      );
      expect(screen.getByText(en.habitsTitle)).toBeTruthy();
      expect(screen.getByText(en.screenNoPermissionTitle)).toBeTruthy();
      expect(
        screen.queryByTestId('habit-custom-fields-editor-card-0')
      ).toBeNull();
      expect(
        screen.queryByTestId('habit-custom-fields-editor-save')
      ).toBeNull();
    } finally {
      backSpy.mockRestore();
    }
  });

  it('defaults canManage to false, merges untouched fields on refresh, and resets on templateId change', async () => {
    const screen = await renderWithTheme(
      <HabitCustomFieldsEditor
        scopeKey="acct-1:ws-1"
        habitId="h-1"
        defaultExpanded
        initialSchema={INITIAL_SCHEMA}
        initialPrimaryMetricKey="glasses"
        onSave={jest.fn()}
      />
    );

    // Omitted canManage defaults to false
    expect(screen.queryByTestId('habit-custom-fields-editor-add')).toBeNull();
    expect(screen.queryByTestId('habit-custom-fields-editor-save')).toBeNull();

    // Enable canManage and edit only field 0 label
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <HabitCustomFieldsEditor
          scopeKey="acct-1:ws-1"
          habitId="h-1"
          canManage
          defaultExpanded
          initialSchema={INITIAL_SCHEMA}
          initialPrimaryMetricKey="glasses"
          onSave={jest.fn()}
        />
      </ThemeProvider>
    );
    await fireEvent.changeText(
      screen.getByTestId('habit-custom-fields-editor-label-0'),
      'My Glasses'
    );

    // Fresh data updates untouched field 1 label while keeping touched field 0 label
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <HabitCustomFieldsEditor
          scopeKey="acct-1:ws-1"
          habitId="h-1"
          canManage
          defaultExpanded
          initialSchema={[
            { ...INITIAL_SCHEMA[0]!, label: 'Server Glasses' },
            { ...INITIAL_SCHEMA[1]!, label: 'Effort Level' },
          ]}
          initialPrimaryMetricKey="glasses"
          onSave={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(
      screen.getByTestId('habit-custom-fields-editor-label-0').props.value
    ).toBe('My Glasses');
    expect(
      screen.getByTestId('habit-custom-fields-editor-label-1').props.value
    ).toBe('Effort Level');

    // Switching templateId on a new habit resets dirty custom fields
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <HabitCustomFieldsEditor
          scopeKey="acct-1:ws-1"
          habitId={null}
          templateId="hydration"
          canManage
          defaultExpanded
          initialSchema={[INITIAL_SCHEMA[0]!]}
          initialPrimaryMetricKey="glasses"
          onSave={jest.fn()}
        />
      </ThemeProvider>
    );
    await fireEvent.changeText(
      screen.getByTestId('habit-custom-fields-editor-label-0'),
      'Edited Hydration'
    );
    await screen.rerender(
      <ThemeProvider reducedMotion>
        <HabitCustomFieldsEditor
          scopeKey="acct-1:ws-1"
          habitId={null}
          templateId="running"
          canManage
          defaultExpanded
          initialSchema={[
            {
              key: 'distance',
              label: 'Distance',
              type: 'number',
              unit: 'km',
              required: true,
              options: [],
            },
          ]}
          initialPrimaryMetricKey="distance"
          onSave={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(
      screen.getByTestId('habit-custom-fields-editor-label-0').props.value
    ).toBe('Distance');
  });
});
